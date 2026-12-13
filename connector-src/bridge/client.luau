return function(context)
local request = context.Request or request
local ConnectWebSocket = context.ConnectWebSocket
local WithTokenQuery = context.WithTokenQuery or function(url) return url end
local HttpService = context.HttpService
local BridgeURL = context.BridgeURL
local WebSocketAvailable = context.WebSocketAvailable
local GetRegistrationInfo = context.GetRegistrationInfo
local SanitizeForOutput = context.SanitizeForOutput
local LuaEncode = context.LuaEncode

--// Base Bridge Class \\--
local BaseBridge = {}; do
    BaseBridge.__index = BaseBridge

    function BaseBridge:BindToType(type, callback)
        self.Callbacks[type] = callback
    end

    function BaseBridge:BindToTypeRaw(type, callback)
        self.Callbacks[type] = callback
        self.RawCallbacks = self.RawCallbacks or {}
        self.RawCallbacks[type] = true
    end

    function BaseBridge:CreateAlias(type, aliases)
        for _, alias in aliases do
            self.Callbacks[alias] = self.Callbacks[type]
            if self.RawCallbacks and self.RawCallbacks[type] then
                self.RawCallbacks[alias] = true
            end
        end
    end

    function BaseBridge:TrackThread(callback)
        local thread
        thread = task.spawn(function()
            callback()
            if thread and self.CommandThreads then
                self.CommandThreads[thread] = nil
            end
        end)
        if self.CommandThreads and coroutine.status(thread) ~= "dead" then
            self.CommandThreads[thread] = true
        end
        return thread
    end

    function BaseBridge:SendTelemetry(channel, payload)
        local socket = self.WebSocket
        if not self.Connected or not socket then return end
        pcall(function()
            socket:Send(HttpService:JSONEncode({
                type = "telemetry",
                channel = channel,
                payload = SanitizeForOutput(payload),
            }))
        end)
    end

    function BaseBridge:MarkReplaced(data)
        self.Replaced = true
        self.DisconnectReason = "replaced: " .. tostring(data and data.reason or "another connector took over")
        self.Connected = false
    end

    function BaseBridge:Destroy()
        self.Connected = false
        local current = coroutine.running()
        for _, field in { "AliveThread", "PollThread", "ProbeThread" } do
            local thread = self[field]
            self[field] = nil
            if thread and thread ~= current then pcall(task.cancel, thread) end
        end
        if self.CommandThreads then
            local threads = self.CommandThreads
            self.CommandThreads = {}
            for thread in threads do
                if thread ~= current then pcall(task.cancel, thread) end
            end
        end
        for _, field in { "MessageConnection", "CloseConnection" } do
            local connection = self[field]
            self[field] = nil
            if connection then pcall(function() connection:Disconnect() end) end
        end
        if self.WebSocket then
            local socket = self.WebSocket
            self.WebSocket = nil
            pcall(function() socket:Close() end)
        end
        if self.Callbacks then table.clear(self.Callbacks) end
        if self.RawCallbacks then table.clear(self.RawCallbacks) end
    end

    function BaseBridge:HandleMessage(data)
        if self.Callbacks[data.type] then
            local success, result = pcall(function()
                return self.Callbacks[data.type](data)
            end)

            if success and result == nil then
                return nil
            end

            if not success then
                return self:FormatResponse(result, data.id, true)
            end

            if self.RawCallbacks and self.RawCallbacks[data.type] then
                return {
                    output = tostring(result),
                    success = true,
                    id = data.id
                }
            end

            return self:FormatResponse(result, data.id, false)
        end
        return nil
    end

    function BaseBridge:FormatResponse(message, id, isError)
        if isError then
            return {
                error = tostring(message),
                success = false,
                id = id
            }
        end

        local output = SanitizeForOutput(message)
        if typeof(output) ~= "table" then
            output = { output }
        end

        return {
            output = LuaEncode(output, {
                Prettify = false
            }),
            success = true,
            id = id
        }
    end

    function BaseBridge:IsAlive()
        local success, result = pcall(function()
            local response
            local thread = task.spawn(function()
                local ok, data = pcall(request, {
                    Url = "http://" .. BridgeURL .. "/health",
                    Method = "GET"
                })
                if ok then
                    response = data
                else
                    self.LastProbeError = "request failed: " .. tostring(data)
                end
            end)
            self.ProbeThread = thread

            local start = os.clock()
            repeat task.wait(0.05) until response ~= nil or os.clock() - start > 5
            self.ProbeThread = nil

            if response == nil then
                task.cancel(thread)
                self.LastProbeError = self.LastProbeError or ("no response from http://" .. BridgeURL .. " within 5 seconds")
                return false
            end

            if response.StatusCode == 426 or response.StatusCode == 200 then
                self.LastProbeError = nil
                return true
            end

            self.LastProbeError = "unexpected HTTP status " .. tostring(response.StatusCode) .. " from http://" .. BridgeURL
            return false
        end)

        if not success then return false end
        return result
    end
end

--// WebSocket Bridge (WS ping/pong heartbeat, zero HTTP spam) \\--
local WebSocketBridge = setmetatable({}, {__index = BaseBridge}); do
    WebSocketBridge.__index = WebSocketBridge

    function WebSocketBridge.new()
        local self = setmetatable({}, WebSocketBridge)

        local retryDelay = 0.5
        local maxRetryDelay = 5
        local maxAttempts = 8
        local attempts = 0

        while not self:IsAlive() do
            attempts += 1
            if attempts >= maxAttempts then
                error("Failed to reach the MCP server at " .. BridgeURL .. " after " .. maxAttempts .. " attempts: " .. tostring(self.LastProbeError or "unknown error"))
            end
            task.wait(retryDelay + math.random() * 0.25)
            retryDelay = math.min(retryDelay * 1.5, maxRetryDelay)
        end

        local wsConnection = nil
        local wsUrl = WithTokenQuery("ws://" .. BridgeURL)
        local connectionThread = task.spawn(function()
            local success, result = pcall(function()
                return ConnectWebSocket(wsUrl)
            end)
            if success then
                wsConnection = result
            end
        end)

        local connectionStart = os.clock()
        repeat task.wait(0.05) until wsConnection ~= nil or os.clock() - connectionStart > 5

        if wsConnection == nil then
            task.cancel(connectionThread)
            error("WebSocket connection timed out after 5 seconds")
        end

        self.WebSocket = wsConnection
        self.Connected = true
        self.Callbacks = {}
        self.CommandThreads = {}
        self.ClientId = nil
        self.LastPongAt = os.clock()
        self.LastPingSentAt = nil
        self.LastPingMs = nil

        -- Lightweight WebSocket ping/pong every 8s (replaces old 1s HTTP polling spam)
        self.AliveThread = task.spawn(function()
            while self.Connected do
                task.wait(8)
                if not self.Connected then break end

                if os.clock() - self.LastPongAt > 26 then
                    self.DisconnectReason = "WebSocket heartbeat timed out (no pong in 26s)"
                    self.Connected = false
                    break
                end

                local socket = self.WebSocket
                if socket then
                    local sentAt = os.clock()
                    self.LastPingSentAt = sentAt
                    local ok = pcall(function()
                        socket:Send(HttpService:JSONEncode({
                            type = "ping",
                            ts = sentAt,
                            pingMs = self.LastPingMs,
                        }))
                    end)
                    if not ok then
                        self.DisconnectReason = "WebSocket send failed during heartbeat"
                        self.Connected = false
                        break
                    end
                end
            end

            local socket = self.WebSocket
            if socket then
                pcall(function() socket:Close() end)
            end
        end)

        self.MessageConnection = self.WebSocket.OnMessage:Connect(function(message)
            local okDecode, data = pcall(function()
                return HttpService:JSONDecode(message)
            end)
            if not okDecode or type(data) ~= "table" then return end

            if data.type == "registered" then
                self.ClientId = data.clientId
                self.LastPongAt = os.clock()
                return
            end
            if data.type == "pong" then
                local now = os.clock()
                self.LastPongAt = now
                if type(data.ts) == "number" then
                    self.LastPingMs = math.max(0, math.floor((now - data.ts) * 1000))
                end
                return
            end
            if data.type == "replaced" then
                self:MarkReplaced(data)
                return
            end

            self:TrackThread(function()
                local response = self:HandleMessage(data)
                local socket = self.WebSocket
                if response and socket and self.Connected then
                    pcall(function()
                        socket:Send(HttpService:JSONEncode(response))
                    end)
                end
            end)
        end)

        self.CloseConnection = self.WebSocket.OnClose:Connect(function()
            self.DisconnectReason = self.DisconnectReason or "the WebSocket was closed"
            self.Connected = false
        end)

        local registered, registrationError = pcall(function()
            self.WebSocket:Send(HttpService:JSONEncode(GetRegistrationInfo()))
        end)
        if not registered then
            self:Destroy()
            error(registrationError)
        end

        return self
    end

    function WebSocketBridge:WaitForDisconnect()
        while self.Connected do
            task.wait(0.1)
        end
    end
end

--// HTTP Polling Bridge \\--
local HTTPBridge = setmetatable({}, {__index = BaseBridge}); do
    HTTPBridge.__index = HTTPBridge

    function HTTPBridge.new()
        local self = setmetatable({}, HTTPBridge)

        local retryDelay = 0.5
        local maxRetryDelay = 5
        local maxAttempts = 8
        local attempts = 0

        while not self:IsAlive() do
            attempts += 1
            if attempts >= maxAttempts then
                error("Failed to reach the MCP server at " .. BridgeURL .. " after " .. maxAttempts .. " attempts: " .. tostring(self.LastProbeError or "unknown error"))
            end
            task.wait(retryDelay + math.random() * 0.25)
            retryDelay = math.min(retryDelay * 1.5, maxRetryDelay)
        end

        self.Connected = true
        self.Callbacks = {}
        self.PollInterval = 0.1
        self.ClientId = nil
        self.CommandThreads = {}

        pcall(function()
            local regResponse = request({
                Url = "http://" .. BridgeURL .. "/register",
                Method = "POST",
                Headers = { ["Content-Type"] = "application/json" },
                Body = HttpService:JSONEncode(GetRegistrationInfo()),
            })
            if regResponse.StatusCode == 200 and regResponse.Body then
                local regData = HttpService:JSONDecode(regResponse.Body)
                self.ClientId = regData.clientId
            end
        end)

        self.PollThread = task.spawn(function()
            local consecutiveFailures = 0

            while self.Connected do
                local gotCommands = false
                local success, pollError = pcall(function()
                    local pollUrl = "http://" .. BridgeURL .. "/poll"
                    if self.ClientId then
                        pollUrl = pollUrl .. "?clientId=" .. self.ClientId
                    end
                    local response = request({
                        Url = pollUrl,
                        Method = "GET"
                    })

                    if response.StatusCode ~= 204 and response.StatusCode ~= 200 then
                        consecutiveFailures += 1
                        if consecutiveFailures >= 3 then
                            self.DisconnectReason = "3 polls in a row returned HTTP " .. tostring(response.StatusCode)
                            self.Connected = false
                        end
                        return
                    end

                    consecutiveFailures = 0

                    if response.Body and response.Body ~= "" then
                        local data = HttpService:JSONDecode(response.Body)
                        local commands = {}
                        if typeof(data) == "table" and data.type == nil and #data > 0 then
                            commands = data
                        elseif typeof(data) == "table" and data.type ~= nil then
                            commands = { data }
                        end

                        for _, command in ipairs(commands) do
                            if command.type == "replaced" then
                                self:MarkReplaced(command)
                                break
                            end
                            gotCommands = true
                            self:TrackThread(function()
                                local result = self:HandleMessage(command)
                                if result == nil or not self.Connected then return end

                                request({
                                    Url = "http://" .. BridgeURL .. "/respond",
                                    Method = "POST",
                                    Headers = { ["Content-Type"] = "application/json" },
                                    Body = HttpService:JSONEncode(result)
                                })
                            end)
                        end
                    end
                end)

                if not success then
                    consecutiveFailures += 1
                    if consecutiveFailures >= 3 then
                        self.DisconnectReason = "3 polls in a row failed: " .. tostring(pollError)
                        self.Connected = false
                    end
                end

                if not gotCommands then
                    task.wait(self.PollInterval)
                end
            end
        end)

        return self
    end

    function HTTPBridge:WaitForDisconnect()
        while self.Connected do
            task.wait(0.1)
        end
    end
end

local function CreateBridge()
    if WebSocketAvailable then
        local success, bridge = pcall(function()
            return WebSocketBridge.new()
        end)
        if success then
            return bridge
        end
    end
    return HTTPBridge.new()
end

return {
    CreateBridge = CreateBridge,
}
end
