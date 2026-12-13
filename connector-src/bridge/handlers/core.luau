return function(context, Bridge)
local LogService = context.LogService
local Compatibility = context.Compatibility
local IsCurrentConnector = context.IsCurrentConnector or function() return true end

    -- Stream live console messages to the localhost Web UI over WebSocket telemetry
    if LogService and LogService.MessageOut then
        local conn
        conn = LogService.MessageOut:Connect(function(message, messageType)
            if not IsCurrentConnector() then
                if conn then pcall(function() conn:Disconnect() end) end
                return
            end
            if Bridge.Connected and Bridge.WebSocket then
                Bridge:SendTelemetry("console", {
                    level = messageType and messageType.Name or "Info",
                    message = tostring(message or ""),
                    ts = os.clock(),
                })
            end
        end)
    end

    Bridge:BindToType("execute", function(data)
        if data.waitForCompletion ~= true then
            task.defer(function()
                Compatibility.SetThreadIdentity(data.threadContext or 8)
                local chunk, compileError = loadstring(data.source)
                assert(chunk, compileError)
                chunk()
            end)
            return nil
        end

        local startedAt = os.clock()
        local capturedLogs = {}
        local captureConn = nil
        if LogService and LogService.MessageOut then
            captureConn = LogService.MessageOut:Connect(function(msg, msgType)
                if #capturedLogs >= 60 then return end
                table.insert(capturedLogs, {
                    level = msgType and msgType.Name or "Output",
                    message = tostring(msg or ""),
                })
            end)
        end

        Compatibility.SetThreadIdentity(data.threadContext or 8)
        local chunk, compileError = loadstring(data.source)
        if not chunk then
            if captureConn then pcall(function() captureConn:Disconnect() end) end
            error("Compile error: " .. tostring(compileError))
        end

        local runtimeErr = nil
        local ok, result = xpcall(function()
            return table.pack(chunk())
        end, function(err)
            runtimeErr = debug.traceback(tostring(err), 2)
            return runtimeErr
        end)

        local captureMs = math.max(0, math.min(tonumber(data.captureConsoleMs) or 150, 5000))
        if captureMs > 0 then
            task.wait(captureMs / 1000)
        end
        if captureConn then pcall(function() captureConn:Disconnect() end) end

        if not ok then
            local logNote = #capturedLogs > 0 and ("\nCaptured console logs:\n" .. context.LuaEncode(capturedLogs, { Prettify = false })) or ""
            error("Runtime error: " .. tostring(runtimeErr) .. logNote)
        end

        return {
            status = "completed",
            durationMs = math.floor((os.clock() - startedAt) * 1000),
            logs = capturedLogs,
            returnValues = result,
        }
    end)

    Bridge:BindToTypeRaw("get-console-output", function(data)
        local limit = math.max(1, math.min(tonumber(data.limit) or 20, 200))
        local logsOrder = data.logsOrder or "NewestFirst"
        local filter = data.filter
        local hasFilter = typeof(filter) == "string" and filter ~= ""
        local summaryOnly = data.summaryOnly == true

        local logs = LogService:GetLogHistory()
        local results = {}
        local matchedCount = 0
        local countsByLevel = {}

        local function matchesFilter(logEntry)
            if not hasFilter then return true end
            return string.find(logEntry.message, filter, 1, true) ~= nil
        end

        local MAX_LOG_MESSAGE_CHARS = 500
        local function formatLogMessage(message)
            local output = tostring(message or "")
            if #output > MAX_LOG_MESSAGE_CHARS then
                output = string.sub(output, 1, MAX_LOG_MESSAGE_CHARS)
                    .. "…(+" .. (#output - MAX_LOG_MESSAGE_CHARS) .. " chars omitted)"
            end
            return output
        end

        if logsOrder == "NewestFirst" then
            for i = #logs, 1, -1 do
                local logEntry = logs[i]
                if not matchesFilter(logEntry) then continue end

                matchedCount += 1
                local levelName = logEntry.messageType and logEntry.messageType.Name or "Unknown"
                countsByLevel[levelName] = (countsByLevel[levelName] or 0) + 1
                if #results < limit then
                    table.insert(results, logEntry)
                end
            end
        else
            for _, logEntry in logs do
                if not matchesFilter(logEntry) then continue end

                matchedCount += 1
                local levelName = logEntry.messageType and logEntry.messageType.Name or "Unknown"
                countsByLevel[levelName] = (countsByLevel[levelName] or 0) + 1
                if #results < limit then
                    table.insert(results, logEntry)
                end
            end
        end

        local outputLines = {}
        if summaryOnly then
            table.insert(outputLines, string.format("Matched %d logs.", matchedCount))
            for levelName, count in countsByLevel do
                table.insert(outputLines, string.format("%s: %d", levelName, count))
            end
            return table.concat(outputLines, "\n")
        end

        table.insert(outputLines, string.format("Displaying %d/%d logs:", #results, matchedCount))

        for _, logEntry in results do
            table.insert(outputLines, string.format(
                "[%s t=%s] %s",
                logEntry.messageType.Name, tostring(logEntry.timestamp),
                formatLogMessage(logEntry.message)
            ))
        end

        return table.concat(outputLines, "\n")
    end)

    Bridge:BindToType("get-data-by-code", function(data)
        Compatibility.SetThreadIdentity(data.threadContext or 8)
        local chunk, compileError = loadstring(data.source)
        assert(chunk, compileError)
        local dataOutput = table.pack(chunk())

        return dataOutput
    end)
end
