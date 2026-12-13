// Modular client & harness setup helper for Dashboard v3.
(function (global) {
  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function renderSetupTab(kind, container, adminFetch) {
    container.innerHTML = '<div class="empty-state">Loading setup info...</div>';

    if (kind === "roblox") {
      const resp = await adminFetch("/api/client-setup");
      const data = await resp.json();
      const snippet =
        data.connectors?.currentMachine?.loaderSnippet ||
        data.loaderSnippet ||
        "";
      container.innerHTML = `
        <p style="margin-top:0;color:var(--muted)">Paste this loader into your Roblox executor (macOS or Windows) or click Install Autoexec under System &amp; Health.</p>
        <pre class="output-pre" style="min-height:180px;background:#0a0c10;border:1px solid var(--border);border-radius:6px;">${escHtml(snippet)}</pre>
        <div style="margin-top:10px;display:flex;gap:8px;">
          <button id="copyLoaderBtn" class="btn btn-primary btn-sm">Copy Loader</button>
        </div>
      `;
      container.querySelector("#copyLoaderBtn")?.addEventListener("click", () => {
        navigator.clipboard?.writeText(snippet);
      });
      return;
    }

    if (kind === "harness") {
      const resp = await adminFetch("/api/client-setup");
      const data = await resp.json();
      const harnesses = (data.harnesses || []).filter((h) => h.detected);
      if (!harnesses.length) {
        container.innerHTML = '<div class="empty-state">No local AI harnesses detected automatically. Use the MCP Config JSON tab for manual setup.</div>';
        return;
      }
      container.innerHTML = `
        <p style="margin-top:0;color:var(--muted)">Select detected AI clients to configure automatically:</p>
        <div class="cards-stack" style="padding:0;margin-bottom:12px;">
          ${harnesses
            .map(
              (h) => `
            <label class="item-box" style="cursor:pointer">
              <div>
                <div class="item-title">${escHtml(h.name)}</div>
                <div class="item-sub">${escHtml(h.reason)}</div>
              </div>
              <input type="checkbox" class="harness-chk" value="${escHtml(h.id)}" checked />
            </label>`
            )
            .join("")}
        </div>
        <button id="installHarnessesBtn" class="btn btn-primary btn-sm">Configure Selected Harnesses</button>
        <div id="harnessInstallStatus" class="item-sub" style="margin-top:8px;"></div>
      `;
      container.querySelector("#installHarnessesBtn")?.addEventListener("click", async () => {
        const selected = [...container.querySelectorAll(".harness-chk:checked")].map((el) => el.value);
        const statusEl = container.querySelector("#harnessInstallStatus");
        if (statusEl) statusEl.textContent = "Configuring...";
        const res = await adminFetch("/api/client-setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: 'install-harnesses', harnesses: selected }),
        });
        const result = await res.json();
        if (statusEl) {
          statusEl.textContent = result.ok
            ? result.restartMessage || `Configured: ${(result.installed || []).join(", ")}`
            : result.error || "Failed to install harnesses.";
        }
      });
      return;
    }

    // kind === "mcp"
    let entrypointPath = "<path-to-repo>/dist/index.js";
    try {
      const resp = await adminFetch("/api/client-setup");
      const data = await resp.json();
      if (data.entrypointPath) entrypointPath = data.entrypointPath;
    } catch {
      // fallback to placeholder
    }
    const snippet = {
      mcpServers: {
        "roblox-mcp": {
          command: "node",
          args: [entrypointPath],
        },
      },
    };
    const jsonText = JSON.stringify(snippet, null, 2);
    container.innerHTML = `
      <p style="margin-top:0;color:var(--muted)">Add this entry to any MCP client config (Cursor, Antigravity, Claude Desktop, Windsurf, Gemini CLI):</p>
      <pre class="output-pre" style="min-height:140px;background:#0a0c10;border:1px solid var(--border);border-radius:6px;">${escHtml(jsonText)}</pre>
      <div style="margin-top:10px;display:flex;gap:8px;">
        <button id="copyMcpJsonBtn" class="btn btn-primary btn-sm">Copy JSON</button>
      </div>
    `;
    container.querySelector("#copyMcpJsonBtn")?.addEventListener("click", () => {
      navigator.clipboard?.writeText(jsonText);
    });
  }

  global.ClientSetupUI = { renderSetupTab };
})(window);
