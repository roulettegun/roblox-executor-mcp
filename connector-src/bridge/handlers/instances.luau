return function(context, Bridge)
local MarketplaceService = context.MarketplaceService
local RobloxReplicatedStorage = context.RobloxReplicatedStorage
local CollectionService = context.CollectionService
local PathResolver = context.PathResolver
local GetScriptByDebugId = context.GetScriptByDebugId
local Compatibility = context.Compatibility
local SanitizeForOutput = context.SanitizeForOutput

    local COMMON_PROPERTIES = {
        "Name", "ClassName", "Archivable", "Enabled", "Disabled", "Visible", "Active",
        "Text", "PlaceholderText", "Value", "Anchored", "CanCollide", "CanTouch", "CanQuery",
        "Transparency", "Size", "Position", "CFrame", "Color", "BrickColor", "Material",
        "WalkSpeed", "JumpPower", "JumpHeight", "Health", "MaxHealth", "AbsolutePosition", "AbsoluteSize",
        "SoundId", "Playing", "Volume", "TimePosition", "TextureId", "Image",
    }

    local function decodeAssignmentValue(raw)
        if type(raw) ~= "table" then return raw end
        local t = raw.type
        if t == "Vector3" then
            return Vector3.new(tonumber(raw.x) or 0, tonumber(raw.y) or 0, tonumber(raw.z) or 0)
        elseif t == "Vector2" then
            return Vector2.new(tonumber(raw.x) or 0, tonumber(raw.y) or 0)
        elseif t == "Color3" then
            if raw.fromRGB then
                return Color3.fromRGB(tonumber(raw.r) or 0, tonumber(raw.g) or 0, tonumber(raw.b) or 0)
            end
            return Color3.new(tonumber(raw.r) or 0, tonumber(raw.g) or 0, tonumber(raw.b) or 0)
        elseif t == "UDim2" then
            return UDim2.new(tonumber(raw.xs) or 0, tonumber(raw.xo) or 0, tonumber(raw.ys) or 0, tonumber(raw.yo) or 0)
        elseif t == "CFrame" and type(raw.components) == "table" then
            return CFrame.new(table.unpack(raw.components))
        elseif t == "Enum" and type(raw.enum) == "string" and type(raw.item) == "string" then
            return Enum[raw.enum][raw.item]
        end
        return raw
    end

    Bridge:BindToType("search-instances", function(data)
        local rootInstance, resolveErr = PathResolver.Resolve(data.root or "game", GetScriptByDebugId)
        assert(typeof(rootInstance) == "Instance", resolveErr or "Root path did not resolve to a valid Instance.")
        local instances = PathResolver.QueryDescendants(rootInstance, data.selector)

        local limit = math.max(1, math.min(tonumber(data.limit) or 20, 100))
        local results = {}

        for i, instance in instances do
            if i > limit then break end
            table.insert(results, {
                Name = instance.Name,
                ClassName = instance.ClassName,
                Path = PathResolver.Format(instance),
                DebugId = instance:GetDebugId()
            })
        end

        return {
            count = #instances,
            limited = #instances > limit,
            results = results
        }
    end)

    Bridge:BindToType("get-game-info", function(data)
        local productOk, productInfo = pcall(function() return MarketplaceService:GetProductInfo(game.PlaceId) end)
        if not productOk or type(productInfo) ~= "table" then productInfo = {} end
        local creator = productInfo.Creator or {}
        local serverType = "Unknown"
        pcall(function() serverType = RobloxReplicatedStorage.GetServerType:InvokeServer() end)

        local info = {
            PlaceId = game.PlaceId,
            GameId = game.GameId,
            PlaceVersion = game.PlaceVersion,
            PlaceName = productInfo.Name,
            Creator = creator.Name,
            CreatorType = creator.CreatorType and tostring(creator.CreatorType) or nil,
            CreatorId = creator.CreatorTargetId,
            JobId = game.JobId,
            ServerType = serverType,
            Executor = context.Compatibility.Info,
        }

        if data.includeDescription == true then
            info.PlaceDescription = productInfo.Description
        end

        return info
    end)

    Bridge:BindToType("get-descendants-tree", function(data)
        local rootInstance, resolveErr = PathResolver.Resolve(data.root, GetScriptByDebugId)
        assert(typeof(rootInstance) == "Instance", resolveErr or "Root path did not resolve to a valid Instance.")

        local maxDepth = math.max(0, math.min(tonumber(data.maxDepth) or 2, 5))
        local maxChildren = math.max(1, math.min(tonumber(data.maxChildren) or 20, 30))
        local classFilter = data.classFilter or ""
        local hasFilter = classFilter ~= ""
        local summaryOnly = data.summaryOnly == true
        local MAX_TREE_NODES = 300
        local nodeBudget = MAX_TREE_NODES
        local budgetHit = false

        if summaryOnly then
            local classCounts = {}
            local visited = 0
            local matched = 0

            local function walk(instance, depth)
                if depth > maxDepth then return end
                for _, child in instance:GetChildren() do
                    visited += 1
                    if not hasFilter or child:IsA(classFilter) then
                        matched += 1
                        classCounts[child.ClassName] = (classCounts[child.ClassName] or 0) + 1
                    end
                    if depth < maxDepth then
                        walk(child, depth + 1)
                    end
                end
            end

            walk(rootInstance, 1)

            return {
                Root = {
                    Name = rootInstance.Name,
                    ClassName = rootInstance.ClassName,
                    ChildCount = #rootInstance:GetChildren(),
                },
                MaxDepth = maxDepth,
                ClassFilter = if hasFilter then classFilter else nil,
                VisitedDescendants = visited,
                MatchedDescendants = matched,
                ClassCounts = classCounts,
            }
        end

        local function buildTree(instance, depth)
            if depth > maxDepth then return nil end

            local children = instance:GetChildren()
            local childNodes = {}
            local shown = 0
            local total = #children

            for _, child in children do
                if shown >= maxChildren then break end
                if nodeBudget <= 0 then
                    budgetHit = true
                    break
                end

                if hasFilter and not child:IsA(classFilter) then
                    if depth < maxDepth then
                        local subtree = buildTree(child, depth + 1)
                        if subtree and subtree.Children and #subtree.Children > 0 then
                            table.insert(childNodes, subtree)
                            shown += 1
                        end
                    end
                    continue
                end

                nodeBudget -= 1

                local node = {
                    Name = child.Name,
                    ClassName = child.ClassName,
                    ChildCount = #child:GetChildren()
                }

                if depth < maxDepth and node.ChildCount > 0 then
                    local subtree = buildTree(child, depth + 1)
                    if subtree then
                        node.Children = subtree.Children
                    end
                end

                table.insert(childNodes, node)
                shown += 1
            end

            return {
                Name = instance.Name,
                ClassName = instance.ClassName,
                ChildCount = total,
                TruncatedAt = if shown < total then shown else nil,
                Children = childNodes
            }
        end

        local tree = buildTree(rootInstance, 0)
        if budgetHit and typeof(tree) == "table" then
            tree.Note = "Output capped at " .. MAX_TREE_NODES .. " nodes. Narrow with classFilter, lower maxDepth, or summaryOnly=true."
        end
        return tree
    end)

    Bridge:BindToType("get-instance-properties", function(data)
        local inst, resolveErr = PathResolver.Resolve(data.path, GetScriptByDebugId)
        assert(typeof(inst) == "Instance", resolveErr or "Path did not resolve to a valid Instance.")

        local propNames = (type(data.properties) == "table" and #data.properties > 0)
            and data.properties
            or COMMON_PROPERTIES
        local props = {}
        for _, propName in ipairs(propNames) do
            if type(propName) == "string" and propName ~= "" then
                local ok, val = pcall(function() return inst[propName] end)
                if ok and typeof(val) ~= "function" and typeof(val) ~= "RBXScriptSignal" then
                    props[propName] = SanitizeForOutput(val)
                end
            end
        end

        local result = {
            Name = inst.Name,
            ClassName = inst.ClassName,
            Path = PathResolver.Format(inst),
            DebugId = inst:GetDebugId(),
            ChildCount = #inst:GetChildren(),
            Properties = props,
        }

        if data.includeAttributes ~= false then
            local okAttrs, attrs = pcall(function() return inst:GetAttributes() end)
            if okAttrs and type(attrs) == "table" then
                result.Attributes = SanitizeForOutput(attrs)
            end
        end

        if data.includeTags ~= false then
            local okTags, tags = pcall(function()
                if CollectionService then return CollectionService:GetTags(inst) end
                return inst:GetTags()
            end)
            if okTags and type(tags) == "table" then
                result.Tags = tags
            end
        end

        return result
    end)

    Bridge:BindToType("set-instance-properties", function(data)
        local inst, resolveErr = PathResolver.Resolve(data.path, GetScriptByDebugId)
        assert(typeof(inst) == "Instance", resolveErr or "Path did not resolve to a valid Instance.")

        local updatedProps = {}
        local failedProps = {}
        if type(data.properties) == "table" then
            for k, v in pairs(data.properties) do
                local ok, err = pcall(function()
                    inst[k] = decodeAssignmentValue(v)
                end)
                if ok then
                    table.insert(updatedProps, k)
                else
                    failedProps[k] = tostring(err)
                end
            end
        end

        local updatedAttrs = {}
        if type(data.attributes) == "table" then
            for k, v in pairs(data.attributes) do
                inst:SetAttribute(k, decodeAssignmentValue(v))
                table.insert(updatedAttrs, k)
            end
        end

        return {
            status = "completed",
            Path = PathResolver.Format(inst),
            updatedProperties = updatedProps,
            updatedAttributes = updatedAttrs,
            failedProperties = next(failedProps) and failedProps or nil,
        }
    end)

    Bridge:BindToType("inspect-module", function(data)
        local modInstance
        if data.debugId then
            modInstance = GetScriptByDebugId(data.debugId)
            assert(modInstance, "No live ModuleScript found with DebugId: " .. tostring(data.debugId))
        else
            local resolved, resolveErr = PathResolver.Resolve(data.path, GetScriptByDebugId)
            assert(typeof(resolved) == "Instance", resolveErr or "Module path not found.")
            modInstance = resolved
        end
        assert(modInstance:IsA("ModuleScript"), "Target instance is not a ModuleScript (got " .. modInstance.ClassName .. ").")

        local maxDepth = math.max(1, math.min(tonumber(data.maxDepth) or 2, 5))
        local maxKeys = math.max(1, math.min(tonumber(data.maxKeys) or 40, 100))

        local function summarizeValue(val, depth, seen)
            local vt = typeof(val)
            if vt == "function" then
                local info = { type = "function" }
                if debug and type(debug.info) == "function" then
                    local ok, name, numParams, isVararg = pcall(debug.info, val, "na")
                    if ok then
                        info.name = name ~= "" and name or nil
                        info.arity = numParams
                        info.vararg = isVararg
                    end
                end
                return info
            elseif vt ~= "table" then
                return { type = vt, preview = SanitizeForOutput(val) }
            end

            if depth >= maxDepth then return { type = "table", truncated = "maxDepth" } end
            if seen[val] then return { type = "table", cyclic = true } end
            seen[val] = true

            local keys = {}
            local count = 0
            local omitted = 0
            for k, v in pairs(val) do
                if count >= maxKeys then
                    omitted += 1
                    continue
                end
                count += 1
                keys[tostring(k)] = summarizeValue(v, depth + 1, seen)
            end
            seen[val] = nil
            return {
                type = "table",
                keyCount = count,
                omittedKeys = omitted > 0 and omitted or nil,
                entries = keys,
            }
        end

        if data.requireIfNeeded == false then
            return {
                Path = PathResolver.Format(modInstance),
                DebugId = modInstance:GetDebugId(),
                note = "requireIfNeeded=false; use get-script-content to read decompiled source without requiring.",
            }
        end

        Compatibility.SetThreadIdentity(8)
        local okReq, exported = pcall(require, modInstance)
        assert(okReq, "require() failed: " .. tostring(exported))

        return {
            Path = PathResolver.Format(modInstance),
            DebugId = modInstance:GetDebugId(),
            ExportShape = summarizeValue(exported, 0, {}),
        }
    end)

    Bridge:BindToType("debug-inspect", function(data)
        local op = data.operation
        local limit = math.max(1, math.min(tonumber(data.limit) or 20, 60))

        if op == "connections" then
            local getconnections = Compatibility.Lookup("getconnections")
            assert(type(getconnections) == "function", "Executor does not expose getconnections().")
            local inst, resolveErr = PathResolver.Resolve(data.instancePath, GetScriptByDebugId)
            assert(typeof(inst) == "Instance", resolveErr or "Instance not found.")
            local signal = inst[data.signalName]
            assert(typeof(signal) == "RBXScriptSignal", tostring(data.signalName) .. " is not an RBXScriptSignal on " .. inst.ClassName)

            local conns = getconnections(signal)
            local out = {}
            for i, conn in ipairs(conns) do
                if i > limit then break end
                local entry = {
                    index = i,
                    Enabled = conn.Enabled,
                    ForeignState = conn.ForeignState,
                    LuaConnection = conn.LuaConnection,
                }
                if type(conn.Function) == "function" and debug and type(debug.info) == "function" then
                    local ok, src, line, name = pcall(debug.info, conn.Function, "sln")
                    if ok then
                        entry.source = src
                        entry.line = line
                        entry.name = name ~= "" and name or nil
                    end
                end
                table.insert(out, entry)
            end
            return {
                totalConnections = #conns,
                truncated = #conns > limit,
                connections = out,
            }
        end

        Compatibility.SetThreadIdentity(8)
        local chunk, compileErr = loadstring(data.functionGetterSource)
        assert(chunk, compileErr)
        local targetFn = chunk()
        assert(type(targetFn) == "function", "functionGetterSource must return a Lua function.")

        if op == "info" then
            local getinfoFn = Compatibility.Lookup("getinfo") or (debug and debug.getinfo)
            if type(getinfoFn) == "function" then
                return SanitizeForOutput(getinfoFn(targetFn))
            end
            local ok, src, line, name, arity, vararg = pcall(debug.info, targetFn, "slna")
            assert(ok, "debug.info failed")
            return { source = src, line = line, name = name, arity = arity, vararg = vararg }
        elseif op == "upvalues" then
            local getupvalues = Compatibility.Lookup("getupvalues") or (debug and debug.getupvalues)
            assert(type(getupvalues) == "function", "Executor does not expose getupvalues().")
            local vals = getupvalues(targetFn)
            local out = {}
            local count = 0
            for k, v in pairs(vals) do
                if count >= limit then break end
                count += 1
                out[tostring(k)] = SanitizeForOutput(v)
            end
            return { count = count, upvalues = out }
        elseif op == "constants" then
            local getconstants = Compatibility.Lookup("getconstants") or (debug and debug.getconstants)
            assert(type(getconstants) == "function", "Executor does not expose getconstants().")
            local vals = getconstants(targetFn)
            local out = {}
            local count = 0
            for k, v in pairs(vals) do
                if count >= limit then break end
                count += 1
                out[tostring(k)] = SanitizeForOutput(v)
            end
            return { count = count, constants = out }
        end

        error("Unknown debug-inspect operation: " .. tostring(op))
    end)
end
