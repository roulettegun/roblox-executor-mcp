-- Safe instance path resolver, formatter, and QueryDescendants Luau polyfill.
local PathResolver = {}

local function isIdentifier(str)
    return type(str) == "string" and string.match(str, "^[A-Za-z_][A-Za-z0-9_]*$") ~= nil
end

local function trim(str)
    return string.match(str, "^%s*(.-)%s*$")
end

local function unquote(str)
    local first = string.sub(str, 1, 1)
    local last = string.sub(str, -1)
    if (first == '"' and last == '"') or (first == "'" and last == "'") then
        local inner = string.sub(str, 2, -2)
        inner = string.gsub(inner, '\\(["\'\\])', "%1")
        inner = string.gsub(inner, "\\n", "\n")
        inner = string.gsub(inner, "\\t", "\t")
        return inner
    end
    return str
end

-- Parse expressions like:
--   game
--   workspace
--   game.Workspace.Model Name["Part-1"]
--   game:GetService("Players").LocalPlayer
function PathResolver.Resolve(pathOrDebugId, getByDebugId)
    if typeof(pathOrDebugId) == "Instance" then
        return pathOrDebugId
    end
    if type(pathOrDebugId) ~= "string" then
        return nil, "Path must be a string."
    end

    local raw = trim(pathOrDebugId)
    if raw == "" then
        return nil, "Path cannot be empty."
    end

    local debugId = string.match(raw, "^<ScriptProxy:%s*(.-)%s*>$")
        or string.match(raw, "^<DebugId:%s*(.-)%s*>$")
    if debugId then
        if type(getByDebugId) == "function" then
            local found = getByDebugId(debugId)
            if found then return found end
        end
        for _, inst in game:GetDescendants() do
            local ok, id = pcall(function() return inst:GetDebugId() end)
            if ok and id == debugId then return inst end
        end
        return nil, "No live instance found with DebugId: " .. debugId
    end

    local pos = 1
    local len = #raw
    local current = nil

    -- Check root prefix
    if string.sub(raw, 1, 4) == "game" and (len == 4 or string.match(string.sub(raw, 5, 5), "[%.%[:]")) then
        current = game
        pos = 5
    elseif string.sub(raw, 1, 9) == "workspace" and (len == 9 or string.match(string.sub(raw, 10, 10), "[%.%[]")) then
        current = workspace
        pos = 10
    else
        current = game
    end

    -- Handle optional :GetService("ServiceName") immediately after game
    if current == game and string.sub(raw, pos, pos) == ":" then
        local svcMatch, after = string.match(raw, '^:GetService%(%s*(["\'][^"\']+["\'])%s*%)()', pos)
        if not svcMatch then
            return nil, "Unsupported method call in path near: " .. string.sub(raw, pos)
        end
        local serviceName = unquote(svcMatch)
        local ok, svc = pcall(function() return game:GetService(serviceName) end)
        if not ok or not svc then
            return nil, "Service not found: " .. serviceName
        end
        current = svc
        pos = after
    end

    while pos <= len do
        local ch = string.sub(raw, pos, pos)
        if ch == "." then
            pos += 1
        elseif ch == "[" then
            local closeIdx = string.find(raw, "]", pos + 1, true)
            if not closeIdx then
                return nil, "Unclosed bracket in path near position " .. tostring(pos)
            end
            local inner = trim(string.sub(raw, pos + 1, closeIdx - 1))
            local childName = unquote(inner)
            local child = current:FindFirstChild(childName)
            if not child and current == game then
                local ok, svc = pcall(function() return game:GetService(childName) end)
                if ok then child = svc end
            end
            if not child then
                return nil, "Child not found: " .. childName .. " under " .. current:GetFullName()
            end
            current = child
            pos = closeIdx + 1
        else
            -- Dot-separated segment; read until next '.' or '[' (allows spaces/hyphens inside names!)
            local nextSep = string.find(raw, "[%.%[]", pos)
            local seg = nextSep and string.sub(raw, pos, nextSep - 1) or string.sub(raw, pos)
            seg = trim(seg)
            if seg == "" then
                return nil, "Empty segment in path near position " .. tostring(pos)
            end
            local child = current:FindFirstChild(seg)
            if not child and current == game then
                local ok, svc = pcall(function() return game:GetService(seg) end)
                if ok then child = svc end
            end
            if not child then
                return nil, "Child not found: " .. seg .. " under " .. current:GetFullName()
            end
            current = child
            pos = nextSep or (len + 1)
        end
    end

    return current
end

function PathResolver.Format(instance)
    if typeof(instance) ~= "Instance" then return tostring(instance) end
    local parts = {}
    local cur = instance
    while cur and cur ~= game do
        local okName, name = pcall(function() return cur.Name end)
        local seg = okName and tostring(name) or "Instance"
        if cur.Parent == game then
            local okClass, className = pcall(function() return cur.ClassName end)
            if okClass and type(className) == "string" then
                table.insert(parts, 1, "game:GetService(" .. string.format("%q", className) .. ")")
                break
            end
        end
        if isIdentifier(seg) then
            table.insert(parts, 1, "." .. seg)
        else
            table.insert(parts, 1, "[" .. string.format("%q", seg) .. "]")
        end
        cur = cur.Parent
    end
    if #parts == 0 then return "game" end
    if string.sub(parts[1], 1, 4) ~= "game" then
        return "game" .. table.concat(parts)
    end
    return table.concat(parts)
end

-- Pure-Luau CSS-like selector polyfill when Instance:QueryDescendants is missing or fails
local function parseValueLiteral(rawVal)
    local v = trim(rawVal)
    if v == "true" then return true end
    if v == "false" then return false end
    if v == "nil" then return nil end
    local n = tonumber(v)
    if n ~= nil then return n end
    return unquote(v)
end

local function matchesSimpleSelector(inst, token)
    if token == "*" or token == "" then return true end
    local rest = token

    -- Class prefix (before any ., #, [, :)
    local classMatch = string.match(rest, "^([A-Za-z_][A-Za-z0-9_]*)")
    if classMatch then
        if not inst:IsA(classMatch) then return false end
        rest = string.sub(rest, #classMatch + 1)
    end

    while #rest > 0 do
        local ch = string.sub(rest, 1, 1)
        if ch == "." then
            local tag = string.match(rest, "^%.([A-Za-z0-9_%-]+)")
            if not tag then return false end
            if not inst:HasTag(tag) then return false end
            rest = string.sub(rest, #tag + 2)
        elseif ch == "#" then
            local name = string.match(rest, "^#([^%.%#%[:%s]+)")
            if not name then return false end
            if inst.Name ~= name then return false end
            rest = string.sub(rest, #name + 2)
        elseif ch == "[" then
            local closeIdx = string.find(rest, "]", 2, true)
            if not closeIdx then return false end
            local inside = trim(string.sub(rest, 2, closeIdx - 1))
            rest = string.sub(rest, closeIdx + 1)
            local eqIdx = string.find(inside, "=", 1, true)
            local key = trim(eqIdx and string.sub(inside, 1, eqIdx - 1) or inside)
            local isAttr = string.sub(key, 1, 1) == "$"
            if isAttr then
                local attrName = string.sub(key, 2)
                local attrVal = inst:GetAttribute(attrName)
                if not eqIdx then
                    if attrVal == nil then return false end
                else
                    local expected = parseValueLiteral(string.sub(inside, eqIdx + 1))
                    if attrVal ~= expected then return false end
                end
            else
                local ok, propVal = pcall(function() return inst[key] end)
                if not ok then return false end
                if eqIdx then
                    local expected = parseValueLiteral(string.sub(inside, eqIdx + 1))
                    if typeof(propVal) == "EnumItem" then
                        if propVal.Name ~= tostring(expected) and tostring(propVal) ~= tostring(expected) then
                            return false
                        end
                    elseif propVal ~= expected then
                        return false
                    end
                elseif not propVal then
                    return false
                end
            end
        else
            return false
        end
    end

    return true
end

function PathResolver.QueryDescendants(rootInstance, selector)
    local ok, nativeResults = pcall(function()
        return rootInstance:QueryDescendants(selector)
    end)
    if ok and type(nativeResults) == "table" then
        return nativeResults
    end

    local results = {}
    local seen = {}
    local descendants = rootInstance:GetDescendants()

    for group in string.gmatch(selector, "[^,]+") do
        local trimmedGroup = trim(group)
        if trimmedGroup ~= "" then
            -- Split on combinators '>' or '>>' or whitespace
            local steps = {}
            local normalized = string.gsub(trimmedGroup, "%s*>>%s*", " >> ")
            normalized = string.gsub(normalized, "%s*>%s*", " > ")
            for part in string.gmatch(normalized, "%S+") do
                table.insert(steps, part)
            end

            local lastToken = steps[#steps]
            if lastToken and lastToken ~= ">" and lastToken ~= ">>" then
                for _, inst in descendants do
                    if not seen[inst] and matchesSimpleSelector(inst, lastToken) then
                        local matched = true
                        local cursor = inst
                        local idx = #steps - 1
                        while idx >= 1 and matched do
                            local op = steps[idx]
                            if op == ">" then
                                local parentToken = steps[idx - 1]
                                cursor = cursor.Parent
                                if not cursor or not matchesSimpleSelector(cursor, parentToken) then
                                    matched = false
                                end
                                idx -= 2
                            elseif op == ">>" then
                                local ancToken = steps[idx - 1]
                                local foundAnc = false
                                local p = cursor.Parent
                                while p do
                                    if matchesSimpleSelector(p, ancToken) then
                                        cursor = p
                                        foundAnc = true
                                        break
                                    end
                                    if p == rootInstance then break end
                                    p = p.Parent
                                end
                                if not foundAnc then matched = false end
                                idx -= 2
                            else
                                local foundAnc = false
                                local p = cursor.Parent
                                while p do
                                    if matchesSimpleSelector(p, op) then
                                        cursor = p
                                        foundAnc = true
                                        break
                                    end
                                    if p == rootInstance then break end
                                    p = p.Parent
                                end
                                if not foundAnc then matched = false end
                                idx -= 1
                            end
                        end

                        if matched then
                            seen[inst] = true
                            table.insert(results, inst)
                        end
                    end
                end
            end
        end
    end

    return results
end

return PathResolver
