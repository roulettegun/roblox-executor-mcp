// Offline, zero-dependency Luau syntax highlighter for Roblox Executor MCP v3.
(function (global) {
  const KEYWORDS = new Set([
    "and", "break", "continue", "do", "else", "elseif", "end", "export",
    "false", "for", "function", "if", "in", "local", "nil", "not", "or",
    "repeat", "return", "then", "true", "type", "typeof", "until", "while",
  ]);

  const BUILTINS = new Set([
    "game", "workspace", "script", "shared", "_G", "Instance", "Vector3",
    "Vector2", "CFrame", "Color3", "UDim2", "UDim", "Enum", "task",
    "string", "table", "math", "debug", "os", "coroutine", "pcall",
    "xpcall", "assert", "error", "print", "warn", "require", "loadstring",
    "pairs", "ipairs", "next", "select", "tonumber", "tostring", "setmetatable",
    "getmetatable", "getgenv", "cloneref", "firesignal", "hookmetamethod",
    "hookfunction", "getconnections", "request", "http_request",
  ]);

  function esc(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function highlightLuau(source) {
    const src = String(source ?? "");
    const out = [];
    let i = 0;
    const n = src.length;

    while (i < n) {
      // Comments (--[[...]] or --...)
      if (src[i] === "-" && src[i + 1] === "-") {
        if (src[i + 2] === "[" && src[i + 3] === "[") {
          const close = src.indexOf("]]", i + 4);
          const end = close === -1 ? n : close + 2;
          out.push('<span class="hl-comment">' + esc(src.slice(i, end)) + "</span>");
          i = end;
          continue;
        }
        const nl = src.indexOf("\n", i);
        const end = nl === -1 ? n : nl;
        out.push('<span class="hl-comment">' + esc(src.slice(i, end)) + "</span>");
        i = end;
        continue;
      }

      // Long strings [[...]]
      if (src[i] === "[" && src[i + 1] === "[") {
        const close = src.indexOf("]]", i + 2);
        const end = close === -1 ? n : close + 2;
        out.push('<span class="hl-string">' + esc(src.slice(i, end)) + "</span>");
        i = end;
        continue;
      }

      // Quoted strings
      if (src[i] === '"' || src[i] === "'") {
        const q = src[i];
        let j = i + 1;
        while (j < n) {
          if (src[j] === "\\") {
            j += 2;
            continue;
          }
          if (src[j] === q || src[j] === "\n") {
            j += 1;
            break;
          }
          j += 1;
        }
        out.push('<span class="hl-string">' + esc(src.slice(i, j)) + "</span>");
        i = j;
        continue;
      }

      // Numbers
      if (/[0-9]/.test(src[i])) {
        let j = i + 1;
        while (j < n && /[0-9a-fA-FxXbB._]/.test(src[j])) j += 1;
        out.push('<span class="hl-number">' + esc(src.slice(i, j)) + "</span>");
        i = j;
        continue;
      }

      // Identifiers / Keywords / Builtins
      if (/[A-Za-z_]/.test(src[i])) {
        let j = i + 1;
        while (j < n && /[A-Za-z0-9_]/.test(src[j])) j += 1;
        const word = src.slice(i, j);
        if (KEYWORDS.has(word)) {
          out.push('<span class="hl-keyword">' + esc(word) + "</span>");
        } else if (BUILTINS.has(word)) {
          out.push('<span class="hl-builtin">' + esc(word) + "</span>");
        } else {
          out.push(esc(word));
        }
        i = j;
        continue;
      }

      out.push(esc(src[i]));
      i += 1;
    }

    return out.join("");
  }

  global.LuauHighlight = { highlightLuau };
})(window);
