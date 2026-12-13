return function(context, Bridge)
local Lookup = context.Compatibility.Lookup

    local function sanitizeRelPath(raw)
        assert(type(raw) == "string", "Path must be a string.")
        local normalized = string.gsub(raw, "\\", "/")
        normalized = string.match(normalized, "^/*(.-)$")
        assert(not string.find(normalized, "..", 1, true), "Path traversal ('..') is not allowed.")
        return normalized
    end

    Bridge:BindToType("executor-fs", function(data)
        local op = data.operation
        local relPath = sanitizeRelPath(data.path or "")

        if op == "list" then
            local listfiles = Lookup("listfiles")
            assert(type(listfiles) == "function", "Executor does not expose listfiles().")
            local entries = listfiles(relPath)
            local out = {}
            if type(entries) == "table" then
                for i, entry in ipairs(entries) do
                    if i > 200 then break end
                    table.insert(out, tostring(entry))
                end
            end
            return { path = relPath, count = #out, entries = out }
        elseif op == "read" then
            local readfile = Lookup("readfile")
            local isfile = Lookup("isfile")
            assert(type(readfile) == "function", "Executor does not expose readfile().")
            if type(isfile) == "function" then
                assert(isfile(relPath), "File does not exist: " .. relPath)
            end
            local content = readfile(relPath)
            return { path = relPath, bytes = #content, content = content }
        elseif op == "write" then
            local writefile = Lookup("writefile")
            assert(type(writefile) == "function", "Executor does not expose writefile().")
            assert(type(data.content) == "string", "content must be a string.")
            writefile(relPath, data.content)
            return { status = "written", path = relPath, bytes = #data.content }
        elseif op == "exists" then
            local isfile = Lookup("isfile")
            local isfolder = Lookup("isfolder")
            assert(type(isfile) == "function" or type(isfolder) == "function", "Executor lacks isfile()/isfolder().")
            return {
                path = relPath,
                isFile = type(isfile) == "function" and isfile(relPath) == true or false,
                isFolder = type(isfolder) == "function" and isfolder(relPath) == true or false,
            }
        elseif op == "mkdir" then
            local makefolder = Lookup("makefolder")
            assert(type(makefolder) == "function", "Executor does not expose makefolder().")
            makefolder(relPath)
            return { status = "created", path = relPath }
        elseif op == "delete" then
            local isfile = Lookup("isfile")
            local isfolder = Lookup("isfolder")
            local delfile = Lookup("delfile")
            local delfolder = Lookup("delfolder")
            if type(isfile) == "function" and isfile(relPath) and type(delfile) == "function" then
                delfile(relPath)
                return { status = "deleted_file", path = relPath }
            elseif type(isfolder) == "function" and isfolder(relPath) and type(delfolder) == "function" then
                delfolder(relPath)
                return { status = "deleted_folder", path = relPath }
            end
            assert(type(delfile) == "function", "Executor does not expose delfile()/delfolder() or target missing.")
            delfile(relPath)
            return { status = "deleted", path = relPath }
        end

        error("Unknown executor-fs operation: " .. tostring(op))
    end)
end
