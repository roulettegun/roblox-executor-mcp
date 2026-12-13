// Roblox Executor MCP v3 — Offline-First Modular Dashboard Controller
(function () {
  const ADMIN_HEADER = "x-roblox-mcp-admin-token";
  let adminToken = null;
  let activeClientId = "";
  let cachedClients = [];
  let cachedScripts = [];
  let currentScriptSource = "";
  let streamPaused = false;
  let streamEvents = [];
  const MAX_STREAM_EVENTS = 300;
  const HISTORY_KEY = "roblox_mcp_v3_snippets";

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function ensureAdminToken() {
    if (adminToken) return adminToken;
    try {
      const resp = await fetch("/api/admin-session");
      if (resp.ok) {
        const data = await resp.json();
        adminToken = data.token || null;
      }
    } catch {
      // ignore
    }
    return adminToken;
  }

  async function apiFetch(url, options = {}) {
    await ensureAdminToken();
    const headers = { ...(options.headers || {}) };
    if (adminToken) headers[ADMIN_HEADER] = adminToken;
    return fetch(url, { ...options, headers });
  }

  // Tabs
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-view").forEach((v) => v.classList.remove("active"));
      btn.classList.add("active");
      const target = document.getElementById("tab-" + btn.dataset.tab);
      if (target) target.classList.add("active");

      if (btn.dataset.tab === "scripts") void loadScripts();
      if (btn.dataset.tab === "clients") {
        void refreshStatus();
        void refreshWindows();
      }
      if (btn.dataset.tab === "system") {
        void refreshDoctor();
        void refreshAutoexec();
        void refreshDecompiler();
      }
    });
  });

  // Status & Clients
  async function refreshStatus() {
    try {
      const resp = await apiFetch("/api/status");
      const data = await resp.json();
      cachedClients = data.clients || [];

      $("serverMeta").textContent =
        `${data.platform}/${data.arch} • ${data.host}:${data.port} • ${data.cache?.scriptCount ?? 0} cached scripts`;

      const select = $("activeClientSelect");
      const prev = activeClientId || select.value;
      if (cachedClients.length === 0) {
        select.innerHTML = '<option value="">No Roblox clients connected</option>';
        activeClientId = "";
      } else {
        select.innerHTML = cachedClients
          .map(
            (c) =>
              `<option value="${esc(c.clientId)}">${esc(c.username)} @ ${esc(c.placeName)} (${esc(c.transport)}${c.pingMs !== undefined ? ` • ${c.pingMs}ms` : ""})</option>`
          )
          .join("");
        if (cachedClients.some((c) => c.clientId === prev)) {
          select.value = prev;
          activeClientId = prev;
        } else {
          activeClientId = cachedClients[0].clientId;
          select.value = activeClientId;
        }
      }

      renderCapabilities();
      renderClientCards();
    } catch (err) {
      $("serverMeta").textContent = "Server status error: " + (err.message || err);
    }
  }

  function currentClient() {
    return cachedClients.find((c) => c.clientId === activeClientId) || cachedClients[0] || null;
  }

  function renderCapabilities() {
    const container = $("activeClientCaps");
    const c = currentClient();
    if (!c || !c.capabilities) {
      container.innerHTML = '<div class="caps-title">Executor Capabilities</div><div class="caps-empty">No capabilities reported yet</div>';
      return;
    }
    const pills = Object.entries(c.capabilities)
      .map(
        ([k, v]) =>
          `<span class="cap-pill ${v ? "on" : "off"}">${esc(k)}</span>`
      )
      .join("");
    container.innerHTML = `
      <div class="caps-title">${esc(c.executorName || "Executor")} ${esc(c.executorVersion || "")}</div>
      <div class="caps-grid">${pills}</div>
    `;
  }

  function renderClientCards() {
    const el = $("clientsCards");
    if (!el) return;
    if (!cachedClients.length) {
      el.innerHTML = '<div class="empty-state">No Roblox game clients connected. Click "+ Connect / Setup" in the top bar.</div>';
      return;
    }
    el.innerHTML = cachedClients
      .map(
        (c) => `
      <div class="item-box">
        <div>
          <div class="item-title">${esc(c.username)} @ ${esc(c.placeName)}</div>
          <div class="item-sub">id=${esc(c.clientId.slice(0, 8))} • place=${esc(c.placeId)} • ${esc(c.transport)}${c.executorName ? ` • ${esc(c.executorName)}` : ""}${c.pingMs !== undefined ? ` • ${c.pingMs}ms` : ""}</div>
        </div>
        <button class="btn btn-sm ${c.clientId === activeClientId ? "btn-primary" : "btn-secondary"}" data-pick-client="${esc(c.clientId)}">
          ${c.clientId === activeClientId ? "Active" : "Target"}
        </button>
      </div>`
      )
      .join("");

    el.querySelectorAll("[data-pick-client]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeClientId = btn.dataset.pickClient;
        $("activeClientSelect").value = activeClientId;
        renderCapabilities();
        renderClientCards();
      });
    });
  }

  $("activeClientSelect").addEventListener("change", (e) => {
    activeClientId = e.target.value;
    renderCapabilities();
    renderClientCards();
  });

  // Live EventBus WebSocket
  function connectEventStream() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/events`);
    const pill = $("wsStatusPill");

    ws.onopen = () => {
      pill.textContent = "Stream: Live";
      pill.className = "pill pill-ok";
    };
    ws.onclose = () => {
      pill.textContent = "Stream: Reconnecting";
      pill.className = "pill pill-warn";
      setTimeout(connectEventStream, 2000);
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "client:connected" || msg.type === "client:disconnected" || msg.type === "client:updated") {
          void refreshStatus();
          return;
        }
        if (streamPaused) return;
        streamEvents.unshift(msg);
        if (streamEvents.length > MAX_STREAM_EVENTS) streamEvents.length = MAX_STREAM_EVENTS;
        $("streamCounter").textContent = String(streamEvents.length);
        renderStreamFeed();
      } catch {
        // ignore
      }
    };
  }

  function renderStreamFeed() {
    const feed = $("liveStreamFeed");
    const q = ($("streamFilterInput").value || "").trim().toLowerCase();
    const kind = $("streamTypeFilter").value;

    const filtered = streamEvents.filter((ev) => {
      if (kind === "console" && ev.type !== "console:log") return false;
      if (kind === "remote-spy" && ev.type !== "remote-spy:event") return false;
      if (kind === "server" && ev.type !== "server:log") return false;
      if (!q) return true;
      return JSON.stringify(ev).toLowerCase().includes(q);
    });

    if (!filtered.length) {
      feed.innerHTML = '<div class="empty-state">No matching live events yet.</div>';
      return;
    }

    feed.innerHTML = filtered
      .slice(0, 150)
      .map((ev) => {
        const time = new Date(ev.timestamp || Date.now()).toLocaleTimeString();
        if (ev.type === "console:log") {
          const lvl = ev.entry?.level || "Output";
          const cls = lvl === "MessageError" ? "pill-err" : lvl === "MessageWarning" ? "pill-warn" : "pill-ok";
          return `<div class="stream-row"><span class="stream-time">${esc(time)}</span><span class="pill ${cls}">${esc(lvl.replace("Message", ""))}</span><div class="stream-msg">${esc(ev.entry?.message)}</div></div>`;
        }
        if (ev.type === "remote-spy:event") {
          const e = ev.event || {};
          return `<div class="stream-row"><span class="stream-time">${esc(time)}</span><span class="pill badge-accent">${esc(e.direction || "Remote")}</span><div class="stream-msg"><strong>${esc(e.remote)}</strong> (${esc(e.method)} #${esc(e.callNumber)})${e.blocked ? " [BLOCKED]" : ""} args=${esc(JSON.stringify(e.argsPreview || []))}</div></div>`;
        }
        return `<div class="stream-row"><span class="stream-time">${esc(time)}</span><span class="pill">${esc(ev.level || ev.type)}</span><div class="stream-msg">${esc(ev.message || JSON.stringify(ev))}</div></div>`;
      })
      .join("");
  }

  $("streamFilterInput").addEventListener("input", renderStreamFeed);
  $("streamTypeFilter").addEventListener("change", renderStreamFeed);
  $("pauseStreamBtn").addEventListener("click", () => {
    streamPaused = !streamPaused;
    $("pauseStreamBtn").textContent = streamPaused ? "Resume" : "Pause";
  });
  $("clearStreamBtn").addEventListener("click", () => {
    streamEvents = [];
    $("streamCounter").textContent = "0";
    renderStreamFeed();
  });

  // Workbench
  function loadSnippetHistory() {
    try {
      const items = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      const list = $("snippetHistory");
      if (!items.length) {
        list.innerHTML = '<span class="empty-state" style="padding:4px;">Run a snippet to save it here.</span>';
        return;
      }
      list.innerHTML = items
        .map((code, i) => `<button class="history-chip" data-idx="${i}" title="${esc(code)}">${esc(code.replace(/\s+/g, " "))}</button>`)
        .join("");
      list.querySelectorAll(".history-chip").forEach((chip) => {
        chip.addEventListener("click", () => {
          $("luauEditor").value = items[Number(chip.dataset.idx)] || "";
        });
      });
    } catch {
      // ignore
    }
  }

  function saveSnippetHistory(code) {
    try {
      const prev = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      const next = [code, ...prev.filter((x) => x !== code)].slice(0, 12);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      loadSnippetHistory();
    } catch {
      // ignore
    }
  }

  async function runWorkbenchLuau() {
    const code = $("luauEditor").value;
    if (!code.trim()) return;
    const wait = $("waitCompletionToggle").checked;
    const threadContext = Number($("identitySelect").value) || 8;
    const out = $("workbenchOutput");
    out.textContent = "Running on client...";
    saveSnippetHistory(code);

    try {
      const resp = await apiFetch("/api/tool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "execute",
          code,
          threadContext,
          waitForCompletion: wait,
          captureConsoleMs: 200,
          ...(activeClientId ? { clientId: activeClientId } : {}),
        }),
      });
      const data = await resp.json();
      out.textContent = data.error ? `ERROR:\n${data.error}` : data.result || JSON.stringify(data, null, 2);
    } catch (err) {
      out.textContent = "Request failed: " + (err.message || err);
    }
  }

  $("runLuauBtn").addEventListener("click", () => void runWorkbenchLuau());
  $("luauEditor").addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void runWorkbenchLuau();
    }
  });
  $("templateSelect").addEventListener("change", (e) => {
    if (e.target.value) {
      $("luauEditor").value = e.target.value;
      e.target.value = "";
    }
  });
  $("clearOutputBtn").addEventListener("click", () => ($("workbenchOutput").textContent = ""));
  $("copyOutputBtn").addEventListener("click", () => {
    navigator.clipboard?.writeText($("workbenchOutput").textContent || "");
  });

  // Scripts
  async function loadScripts() {
    if (!activeClientId) {
      $("scriptsSummary").textContent = "No active client";
      $("scriptsList").innerHTML = '<div class="empty-state">Connect a Roblox client first.</div>';
      return;
    }
    const resp = await apiFetch(`/api/scripts?clientId=${encodeURIComponent(activeClientId)}`);
    const data = await resp.json();
    cachedScripts = data.scripts || [];
    $("scriptsSummary").textContent = `${cachedScripts.length} scripts (${data.processedSources ?? 0}/${data.sourcesToMap ?? 0} indexed)`;
    renderScriptsList();
  }

  function renderScriptsList() {
    const q = ($("scriptFilterInput").value || "").trim().toLowerCase();
    const list = cachedScripts.filter((s) => !q || (s.path || "").toLowerCase().includes(q));
    if (!list.length) {
      $("scriptsList").innerHTML = '<div class="empty-state">No scripts match filter.</div>';
      return;
    }
    $("scriptsList").innerHTML = list
      .slice(0, 300)
      .map(
        (s) => `
      <div class="script-row" data-debug-id="${esc(s.debugId)}">
        <div class="script-row-path">${esc(s.path)}</div>
        <div class="script-row-meta">${s.lines} lines • ${s.bytes} B</div>
      </div>`
      )
      .join("");
    $("scriptsList").querySelectorAll(".script-row").forEach((row) => {
      row.addEventListener("click", () => void viewScriptSource(row.dataset.debugId));
    });
  }

  async function viewScriptSource(debugId) {
    const resp = await apiFetch(
      `/api/scripts/source?clientId=${encodeURIComponent(activeClientId)}&debugId=${encodeURIComponent(debugId)}`
    );
    const data = await resp.json();
    $("scriptViewerTitle").textContent = data.path || debugId;
    currentScriptSource = data.source || "";
    const highlighted = window.LuauHighlight
      ? window.LuauHighlight.highlightLuau(currentScriptSource)
      : esc(currentScriptSource);
    $("scriptViewerCode").innerHTML = `<code>${highlighted}</code>`;
  }

  $("scriptFilterInput").addEventListener("input", renderScriptsList);
  $("copyScriptBtn").addEventListener("click", () => navigator.clipboard?.writeText(currentScriptSource));
  $("startMappingBtn").addEventListener("click", async () => {
    await apiFetch("/api/tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "script-grep",
        query: "game",
        limit: 1,
        ...(activeClientId ? { clientId: activeClientId } : {}),
      }),
    });
    setTimeout(() => void loadScripts(), 1000);
  });
  $("grepScriptsBtn").addEventListener("click", async () => {
    const query = ($("scriptFilterInput").value || "").trim();
    if (!query) return;
    const resp = await apiFetch("/api/tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "script-grep",
        query,
        literal: true,
        ...(activeClientId ? { clientId: activeClientId } : {}),
      }),
    });
    const data = await resp.json();
    $("scriptViewerTitle").textContent = `Grep: ${query}`;
    $("scriptViewerCode").textContent = data.result || data.error || "No matches.";
  });

  // OS Windows & Screenshot
  async function refreshWindows() {
    const el = $("osWindowsList");
    const resp = await apiFetch("/api/windows");
    const data = await resp.json();
    if (data.error) {
      el.innerHTML = `<div class="empty-state">${esc(data.error)}</div>`;
      return;
    }
    const wins = data.windows || [];
    if (!wins.length) {
      el.innerHTML = '<div class="empty-state">No visible Roblox OS windows detected.</div>';
      return;
    }
    el.innerHTML = wins
      .map(
        (w) => `
      <div class="item-box">
        <div>
          <div class="item-title">${esc(w.title)}</div>
          <div class="item-sub">PID ${w.pid} • windowId=${esc(w.windowId)} • ${w.bounds ? `${w.bounds.width}x${w.bounds.height}` : ""}</div>
        </div>
        <button class="btn btn-secondary btn-xs" data-shot-wid="${esc(w.windowId)}">Capture</button>
      </div>`
      )
      .join("");
    el.querySelectorAll("[data-shot-wid]").forEach((b) => {
      b.addEventListener("click", () => void captureWindow({ windowId: b.dataset.shotWid }));
    });
  }

  async function captureWindow(params = {}) {
    const modal = $("screenshotModal");
    const body = $("screenshotModalBody");
    modal.classList.remove("hidden");
    body.innerHTML = '<div class="empty-state">Capturing Roblox window...</div>';

    const resp = await apiFetch("/api/screenshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maxWidth: 1280, ...params }),
    });
    const data = await resp.json();
    if (data.error) {
      body.innerHTML = `<div class="empty-state">${esc(data.error)}${data.permissionHint ? `<br/><br/>${esc(data.permissionHint)}` : ""}</div>`;
      return;
    }
    if (data.needsDisambiguation && data.windows) {
      body.innerHTML = data.windows
        .map(
          (w) => `<div class="item-box" style="margin-bottom:8px;"><div><div class="item-title">${esc(w.title)}</div><div class="item-sub">PID ${w.pid} • windowId=${esc(w.windowId)}</div></div><button class="btn btn-primary btn-xs" data-pick-win="${esc(w.windowId)}">Capture This</button></div>`
        )
        .join("");
      body.querySelectorAll("[data-pick-win]").forEach((btn) => {
        btn.addEventListener("click", () => void captureWindow({ windowId: btn.dataset.pickWin }));
      });
      return;
    }
    if (data.imageBase64) {
      $("screenshotModalTitle").textContent = `Roblox Window Screenshot (${data.width || "?"}x${data.height || "?"} • ${data.platform || ""})`;
      body.innerHTML = `<img class="screenshot-img" src="data:${esc(data.mimeType || "image/jpeg")};base64,${data.imageBase64}" alt="Roblox Screenshot" />`;
    }
  }

  $("screenshotBtn").addEventListener("click", () => void captureWindow());
  $("closeScreenshotModal").addEventListener("click", () => $("screenshotModal").classList.add("hidden"));
  $("refreshClientsBtn").addEventListener("click", () => void refreshStatus());
  $("refreshWindowsBtn").addEventListener("click", () => void refreshWindows());

  // System Doctor, Autoexec & Decompiler
  async function refreshDoctor() {
    const resp = await apiFetch("/api/doctor");
    const data = await resp.json();
    $("doctorChecks").innerHTML = (data.checks || [])
      .map((c) => {
        const cls = c.status === "pass" ? "pill-ok" : c.status === "warn" ? "pill-warn" : "pill-err";
        return `<div class="item-box"><div><div class="item-title">${esc(c.label)}</div><div class="item-sub">${esc(c.detail)}</div></div><span class="pill ${cls}">${esc(c.status.toUpperCase())}</span></div>`;
      })
      .join("");
  }

  async function refreshAutoexec() {
    const resp = await apiFetch("/api/autoexec");
    const data = await resp.json();
    const detected = data.detectedTargets || [];
    $("autoexecList").innerHTML = detected.length
      ? detected
          .map(
            (t) => `<div class="item-box"><div><div class="item-title">${esc(t.name)}</div><div class="item-sub">${esc(t.folder)}</div></div><span class="pill ${t.installed ? "pill-ok" : "pill-warn"}">${t.installed ? "Installed" : "Not Installed"}</span></div>`
          )
          .join("")
      : '<div class="empty-state">No standard executor autoexec folders found on this machine. Add a custom folder below.</div>';
  }

  async function refreshDecompiler() {
    const [decResp, semResp] = await Promise.all([
      apiFetch("/api/decompiler-settings"),
      apiFetch("/api/semantic-settings"),
    ]);
    const dec = await decResp.json();
    const sem = await semResp.json();
    $("decompilerSummary").innerHTML = `
      <div class="item-box"><div><div class="item-title">Decompiler Order</div><div class="item-sub">${esc((dec.providerOrder || []).join(" → "))}</div></div></div>
      <div class="item-box"><div><div class="item-title">Semantic Provider</div><div class="item-sub">${esc(sem.provider)} (${esc(sem.provider === "ollama" ? sem.ollamaModel : sem.openaiModel)})</div></div></div>
    `;
  }

  $("refreshDoctorBtn").addEventListener("click", () => void refreshDoctor());
  $("installAutoexecBtn").addEventListener("click", async () => {
    await apiFetch("/api/autoexec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "install" }),
    });
    void refreshAutoexec();
  });
  $("removeAutoexecBtn").addEventListener("click", async () => {
    await apiFetch("/api/autoexec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "remove" }),
    });
    void refreshAutoexec();
  });
  $("addCustomExecBtn").addEventListener("click", async () => {
    const name = $("customExecName").value.trim();
    const folder = $("customExecFolder").value.trim();
    if (!folder) return;
    await apiFetch("/api/autoexec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "add-custom", name, folder }),
    });
    $("customExecName").value = "";
    $("customExecFolder").value = "";
    void refreshAutoexec();
  });

  // Setup Modal
  let activeSetupKind = "roblox";
  function openSetup(kind = "roblox") {
    activeSetupKind = kind;
    $("setupModal").classList.remove("hidden");
    document.querySelectorAll(".setup-kind-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.addClientKind === kind);
    });
    void window.ClientSetupUI?.renderSetupTab(kind, $("setupPanelBody"), apiFetch);
  }
  $("setupModalBtn").addEventListener("click", () => openSetup(activeSetupKind));
  $("closeSetupModal").addEventListener("click", () => $("setupModal").classList.add("hidden"));
  document.querySelectorAll(".setup-kind-btn").forEach((btn) => {
    btn.addEventListener("click", () => openSetup(btn.dataset.addClientKind));
  });

  // Boot
  loadSnippetHistory();
  void refreshStatus();
  connectEventStream();
  setInterval(() => void refreshStatus(), 10000);
})();
