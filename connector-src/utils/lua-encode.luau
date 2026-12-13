-- Self-contained deterministic Luau value serializer (replaces external GitHub LuaEncode fetch).
local function escapeString(str)
    local out = string.gsub(str, "[%z\1-\31\\\"']", function(ch)
        if ch == "\\" then return "\\\\" end
        if ch == '"' then return '\\"' end
        if ch == "\n" then return "\\n" end
        if ch == "\r" then return "\\r" end
        if ch == "\t" then return "\\t" end
        return string.format("\\%03d", string.byte(ch))
    end)
    return '"' .. out .. '"'
end

local function isIdentifier(str)
    return type(str) == "string" and string.match(str, "^[A-Za-z_][A-Za-z0-9_]*$") ~= nil
end

local function formatInstancePath(inst)
    local parts = {}
    local cur = inst
    while cur and cur ~= game do
        local okName, name = pcall(function() return cur.Name end)
        local seg = okName and tostring(name) or "Instance"
        if cur.Parent == game then
            local okClass, className = pcall(function() return cur.ClassName end)
            if okClass and type(className) == "string" then
                table.insert(parts, 1, "game:GetService(" .. escapeString(className) .. ")")
                break
            end
        end
        if isIdentifier(seg) then
            table.insert(parts, 1, "." .. seg)
        else
            table.insert(parts, 1, "[" .. escapeString(seg) .. "]")
        end
        cur = cur.Parent
    end
    if #parts == 0 then
        return "game"
    end
    local first = parts[1]
    if string.sub(first, 1, 4) ~= "game" then
        return "game" .. table.concat(parts)
    end
    return table.concat(parts)
end

local function encodeValue(value, options, depth, seen)
    local maxDepth = (options and options.MaxDepth) or 10
    local maxEntries = (options and options.MaxEntries) or 200
    local vType = typeof(value)

    if vType == "nil" then
        return "nil"
    elseif vType == "boolean" then
        return value and "true" or "false"
    elseif vType == "number" then
        if value ~= value then
            return "0/0"
        elseif value == math.huge then
            return "math.huge"
        elseif value == -math.huge then
            return "-math.huge"
        end
        return tostring(value)
    elseif vType == "string" then
        return escapeString(value)
    elseif vType == "Instance" then
        return formatInstancePath(value)
    elseif vType == "Vector3" then
        return string.format("Vector3.new(%s, %s, %s)", tostring(value.X), tostring(value.Y), tostring(value.Z))
    elseif vType == "Vector2" then
        return string.format("Vector2.new(%s, %s)", tostring(value.X), tostring(value.Y))
    elseif vType == "CFrame" then
        local c = { value:GetComponents() }
        for i = 1, #c do c[i] = tostring(c[i]) end
        return "CFrame.new(" .. table.concat(c, ", ") .. ")"
    elseif vType == "Color3" then
        return string.format("Color3.new(%s, %s, %s)", tostring(value.R), tostring(value.G), tostring(value.B))
    elseif vType == "UDim2" then
        return string.format("UDim2.new(%s, %s, %s, %s)", tostring(value.X.Scale), tostring(value.X.Offset), tostring(value.Y.Scale), tostring(value.Y.Offset))
    elseif vType == "UDim" then
        return string.format("UDim.new(%s, %s)", tostring(value.Scale), tostring(value.Offset))
    elseif vType == "EnumItem" then
        return tostring(value)
    elseif vType == "BrickColor" then
        return "BrickColor.new(" .. escapeString(tostring(value)) .. ")"
    elseif vType ~= "table" then
        return escapeString("<" .. vType .. ": " .. tostring(value) .. ">")
    end

    if depth >= maxDepth then
        return escapeString("<table: max depth>")
    end
    if seen[value] then
        return escapeString("<cyclic table>")
    end
    seen[value] = true

    local prettify = options and options.Prettify == true
    local indent = prettify and string.rep("  ", depth + 1) or ""
    local closingIndent = prettify and string.rep("  ", depth) or ""
    local sep = prettify and ",\n" or ", "

    -- Check if pure 1..n array
    local arrayCount = #value
    local totalKeys = 0
    for _ in pairs(value) do
        totalKeys += 1
        if totalKeys > maxEntries then break end
    end

    local isArray = arrayCount > 0 and totalKeys == arrayCount
    local entries = {}
    local count = 0

    if isArray then
        for i = 1, arrayCount do
            count += 1
            if count > maxEntries then
                table.insert(entries, indent .. escapeString("... truncated"))
                break
            end
            table.insert(entries, indent .. encodeValue(value[i], options, depth + 1, seen))
        end
    else
        for k, v in pairs(value) do
            count += 1
            if count > maxEntries then
                table.insert(entries, indent .. '["__truncated"] = true')
                break
            end
            local keyStr
            if type(k) == "string" and isIdentifier(k) then
                keyStr = k
            else
                keyStr = "[" .. encodeValue(k, options, depth + 1, seen) .. "]"
            end
            table.insert(entries, indent .. keyStr .. " = " .. encodeValue(v, options, depth + 1, seen))
        end
    end

    seen[value] = nil
    if #entries == 0 then
        return "{}"
    end
    if prettify then
        return "{\n" .. table.concat(entries, sep) .. "\n" .. closingIndent .. "}"
    end
    return "{ " .. table.concat(entries, sep) .. " }"
end

return function(value, options)
    return encodeValue(value, options, 0, {})
end
