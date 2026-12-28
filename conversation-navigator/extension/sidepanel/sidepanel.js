(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const CONTENT_FILES = ["content/message-extractor.js", "content/navigator.js", "content/content.js"];
  const REQUEST_TIMEOUT_MS = 240000;

  const S = {
    tab: null,
    conv: null, // result of CN_EXTRACT for the active chat
    record: null, // saved index for that chat
    settings: { ...CNStorage.DEFAULTS },
    busy: false,
    expanded: new Set(),
    reloadTimer: null,
    suppressAuto: false,
    activeNodeId: null,
    filter: "",
    retries: 0,
  };

  // ---------------------------------------------------------------- helpers
  const isChat = (url) => /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(url || "");

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function timeAgo(ts) {
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  }

  class ApiError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }

  async function api(path, body) {
    const base = S.settings.backendUrl.replace(/\/+$/, "");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } catch (e) {
      setBackendDot(false);
      throw new ApiError("backend_offline", e.name === "AbortError"
        ? "The backend took too long to respond."
        : `Cannot reach the local backend at ${base}. Start it with: uvicorn app.main:app --host 127.0.0.1 --port 8000`);
    } finally {
      clearTimeout(timer);
    }
    setBackendDot(true);
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON */ }
    if (!res.ok) {
      const d = data && data.detail;
      throw new ApiError((d && d.code) || "http_" + res.status,
        (d && d.message) || (typeof d === "string" ? d : `Backend error (HTTP ${res.status}).`));
    }
    return data;
  }

  function setBackendDot(ok, info) {
    const d = $("backend-dot");
    d.className = "dot " + (ok ? "ok" : "bad");
    d.title = ok ? "Backend connected" + (info || "") : "Backend not reachable";
  }

  async function checkHealth() {
    try {
      const h = await api("/health");
      const p = h.providers || {};
      const names = ["groq", "gemini"].filter((n) => p[n]);
      setBackendDot(true, names.length ? ` — keys: ${names.join(", ")}` : " — no API keys configured!");
      return h;
    } catch (_) { return null; }
  }

  // ------------------------------------------------------- tab communication
  async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab || null;
  }

  async function sendToTab(tabId, msg) {
    try {
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch (_) {
      // Content script missing (tab opened before install/reload): inject it and retry once.
      await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
      return await chrome.tabs.sendMessage(tabId, msg);
    }
  }

  // ------------------------------------------------------------------- views
  function showBanner(text, kind, actionLabel, action) {
    const b = $("banner");
    b.textContent = text;
    b.className = kind === "error" ? "error" : "";
    if (actionLabel) {
      const btn = el("button", null, actionLabel);
      btn.addEventListener("click", action);
      b.appendChild(btn);
    }
    b.hidden = false;
  }
  const hideBanner = () => { $("banner").hidden = true; };

  function setView(node) {
    const v = $("view");
    v.replaceChildren(node);
  }

  function stateBox(title, text, withSpinner, buttonLabel, onClick) {
    const box = el("div", "state");
    if (withSpinner) box.appendChild(el("div", "spinner"));
    box.appendChild(el("strong", null, title));
    if (text) box.appendChild(el("div", null, text));
    if (buttonLabel) {
      const b = el("button", "primary", buttonLabel);
      b.addEventListener("click", onClick);
      box.appendChild(b);
    }
    return box;
  }

  const showEmpty = (title, text, label, fn) => setView(stateBox(title, text, false, label, fn));
  const showLoading = (text) => setView(stateBox("Working…", text, true));
  const showError = (text) => setView(stateBox("Something went wrong", text, false, "Retry", () => refresh()));

  function newMessages() {
    if (!S.record || !S.conv) return [];
    const known = new Set(S.record.indexed_ids || []);
    return S.conv.messages.filter((m) => !known.has(m.id));
  }

  function updateChrome() {
    const c = S.conv, r = S.record;
    $("conv-title").textContent = c ? c.title : "—";
    const hasChat = !!(c && c.conversation_id);
    const fresh = newMessages();
    $("btn-index").disabled = S.busy || !hasChat || !c.messages.length;
    $("btn-index").textContent = r ? "Rebuild index" : "Generate index";
    $("btn-index").classList.toggle("primary", !r);
    $("btn-update").hidden = !(r && fresh.length);
    $("btn-update").disabled = S.busy;
    $("btn-update").textContent = `Update (+${fresh.length})`;
    $("btn-older").disabled = S.busy || !hasChat;
    $("btn-refresh").disabled = S.busy;
    $("btn-expand").disabled = $("btn-collapse").disabled = !r;
    $("filter").disabled = !r;

    let meta = "";
    if (c && hasChat) {
      meta = `${c.messages.length} messages loaded in page`;
      if (r) {
        meta += ` · indexed ${timeAgo(r.last_indexed)}`;
        if (fresh.length) meta += ` · ${fresh.length} new`;
        else if (r.fingerprint !== c.fingerprint) meta += " · content changed (rebuild to refresh)";
      }
    }
    $("conv-meta").textContent = meta;
  }

  // -------------------------------------------------------------------- tree
  function countLeaves(n) {
    return (n.subtopics || []).length ? n.subtopics.reduce((a, k) => a + countLeaves(k), 0) : 1;
  }

  function descendantIds(node) {
    return [...(node.message_ids || []), ...(node.subtopics || []).flatMap(descendantIds)];
  }

  // Messages that belong to this node itself (not already shown under one of its subtopics), in chat order.
  function ownMessageIds(n) {
    const msgs = (S.record && S.record.msgs) || {};
    const inKids = new Set((n.subtopics || []).flatMap(descendantIds));
    const order = new Map((S.record.indexed_ids || []).map((id, i) => [id, i]));
    return [...new Set(n.message_ids || [])]
      .filter((id) => msgs[id] && !inKids.has(id))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  }

  // Plain-text rendering of a message; ``` fences become code blocks. Uses textContent only (no HTML injection).
  function renderBody(text) {
    const body = el("div", "body");
    text.split(/```/).forEach((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf("\n");
        const lang = nl > -1 ? part.slice(0, nl).trim() : "";
        const pre = el("pre", "code", (nl > -1 ? part.slice(nl + 1) : part).replace(/\n$/, ""));
        if (lang) pre.dataset.lang = lang;
        body.appendChild(pre);
      } else if (part.trim()) {
        body.appendChild(el("div", "para", part.trim()));
      }
    });
    return body;
  }

  function renderMessage(id, node, row) {
    const m = S.record.msgs[id];
    const box = el("div", "msg " + m.role);
    const head = el("div", "who");
    head.appendChild(el("span", null, m.role === "user" ? "You" : "ChatGPT"));
    const jump = el("button", "jump", "Jump ↗");
    jump.title = "Scroll the chat to this message";
    jump.addEventListener("click", () => navigateTo({ ...node, message_ids: [id], subtopics: [] }, row));
    head.appendChild(jump);
    box.appendChild(head);
    box.appendChild(renderBody(m.text));
    return box;
  }

  function renderTree(nodes) {
    const ul = el("ul", "tree");
    ul.setAttribute("role", "tree");
    nodes.forEach((n, i) => { const li = renderNode(n, 0, String(i + 1)); if (li) ul.appendChild(li); });
    return ul;
  }

  function nodeMatches(n, q) {
    if (n.title.toLowerCase().includes(q)) return true;
    const msgs = (S.record && S.record.msgs) || {};
    if ((n.message_ids || []).some((id) => msgs[id] && msgs[id].text.toLowerCase().includes(q))) return true;
    return (n.subtopics || []).some((k) => nodeMatches(k, q));
  }

  function renderNode(n, depth, label) {
    if (S.filter && !nodeMatches(n, S.filter)) return null;
    const li = el("li");
    li.setAttribute("role", "treeitem");
    const kids = n.subtopics || [];
    const shown = ownMessageIds(n);
    const hasDetail = kids.length > 0 || shown.length > 0;
    const open = S.filter ? true : S.expanded.has(n.id);
    const row = el("div", "row-node");
    row.dataset.id = n.id;
    if (S.activeNodeId === n.id) row.classList.add("active");

    const chev = el("button", "chev" + (hasDetail ? "" : " spacer"), "▸");
    chev.setAttribute("aria-label", "Show answer and subtopics");
    chev.setAttribute("aria-expanded", String(open));
    row.appendChild(chev);
    row.appendChild(el("span", "num", label));

    const title = el("button", "topic depth" + Math.min(depth, 2), n.title);
    title.title = "Jump to this discussion";
    title.addEventListener("click", () => navigateTo(n, row));
    row.appendChild(title);

    if (kids.length) row.appendChild(el("span", "count", String(countLeaves(n))));
    li.appendChild(row);

    if (hasDetail) {
      const detail = el("div", "detail");
      detail.hidden = !open;
      shown.forEach((id) => detail.appendChild(renderMessage(id, n, row)));
      if (kids.length) {
        const sub = el("ul");
        sub.setAttribute("role", "group");
        kids.forEach((k, i) => { const kli = renderNode(k, depth + 1, `${label}.${i + 1}`); if (kli) sub.appendChild(kli); });
        detail.appendChild(sub);
      }
      li.appendChild(detail);
      chev.addEventListener("click", () => {
        const now = detail.hidden;
        detail.hidden = !now;
        chev.setAttribute("aria-expanded", String(now));
        now ? S.expanded.add(n.id) : S.expanded.delete(n.id);
        persistUi();
      });
    }
    return li;
  }

  function setAllExpanded(open) {
    if (!S.record) return;
    S.expanded = new Set();
    if (open) (function add(ns) { ns.forEach((n) => { S.expanded.add(n.id); add(n.subtopics || []); }); })(S.record.hierarchy);
    persistUi();
    renderRecord();
  }

  let persistTimer = null;
  function persistUi() {
    if (!S.record) return;
    S.record.ui_expanded = [...S.expanded];
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => CNStorage.saveConversation(S.record), 300);
  }

  function renderRecord() {
    if (!S.record || !S.record.hierarchy.length) {
      showEmpty("No topics yet", "Generate an index to build the topic hierarchy.", null);
      return;
    }
    const tree = renderTree(S.record.hierarchy);
    if (!tree.children.length) { showEmpty("No matches", `Nothing matches “${S.filter}”.`); return; }
    setView(tree);
  }

  async function navigateTo(node, rowEl) {
    const tab = await getActiveTab();
    if (!tab || !isChat(tab.url)) { showBanner("Switch to the ChatGPT tab first."); return; }
    try {
      const res = await sendToTab(tab.id, { type: "CN_SCROLL", message_ids: descendantIds(node) });
      if (res && res.ok) {
        hideBanner();
        document.querySelectorAll(".row-node.active").forEach((r) => r.classList.remove("active"));
        rowEl.classList.add("active");
        S.activeNodeId = node.id;
      } else {
        showBanner("Couldn't find that discussion in the page. Scan the whole chat, then click again.",
          "warn", "Scan whole chat", loadOlder);
      }
    } catch (e) {
      showBanner("Couldn't reach the ChatGPT page. Reload the tab and try again.", "error");
    }
  }

  // ----------------------------------------------------------------- actions
  async function refresh() {
    clearTimeout(S.reloadTimer);
    const tab = await getActiveTab();
    if (!tab || !isChat(tab.url)) {
      S.tab = S.conv = S.record = null;
      updateChrome();
      showEmpty("Open a ChatGPT conversation", "Navigate to a chat on chatgpt.com, then open this panel.");
      return;
    }
    S.tab = tab;
    let data;
    try {
      data = await sendToTab(tab.id, { type: "CN_EXTRACT" });
    } catch (e) {
      S.conv = null; S.record = null; updateChrome();
      showError("Couldn't read the ChatGPT page. Reload the tab and try again.");
      return;
    }
    if (!data || !data.conversation_id) {
      S.conv = S.record = null;
      updateChrome();
      showEmpty("Open a saved conversation", "This chat has no ID yet. Send a message or open an existing conversation.");
      return;
    }
    const switched = !S.conv || S.conv.conversation_id !== data.conversation_id;
    if (!data.messages.length && S.retries < 3) { // page may still be rendering after a chat switch
      S.retries += 1;
      scheduleRefresh(1000);
    } else if (data.messages.length) S.retries = 0;
    S.conv = data;
    if (switched || !S.record) {
      S.record = await CNStorage.getConversation(data.conversation_id);
      S.expanded = new Set(S.record ? S.record.ui_expanded || S.record.hierarchy.map((n) => n.id) : []);
      S.activeNodeId = null;
      if (switched) hideBanner();
    }
    updateChrome();
    if (!S.busy) {
      if (S.record) renderRecord();
      else if (!data.messages.length) await showNoMessages();
      else showEmpty("No index for this chat yet",
        `${data.messages.length} messages are loaded. Generate a topic hierarchy to navigate them.`,
        "Generate index", generate);
    }
    if (S.record && newMessages().length && S.settings.autoUpdate && !S.busy && !data.streaming && !S.suppressAuto) {
      update();
    }
    S.suppressAuto = false;
  }

  async function showNoMessages() {
    let diag = "";
    try { diag = JSON.stringify(await sendToTab(S.tab.id, { type: "CN_DIAG" }), null, 1); } catch (_) { /* ignore */ }
    const box = stateBox("No messages found on this page",
      "Reload the ChatGPT tab (F5) and try again. If this persists, ChatGPT's page layout needs a selector update; send this to the developer:");
    if (diag) { const pre = el("pre", null, diag); pre.style.cssText = "text-align:left;white-space:pre-wrap;font-size:11px;user-select:all"; box.appendChild(pre); }
    setView(box);
  }

  function toMsgs(list) {
    return Object.fromEntries(list.map((m) => [m.id, { role: m.role, text: m.text }]));
  }

  function messagePayload(list) {
    return list.map(({ id, role, text }) => ({ id, role, text }));
  }

  async function saveResult(res, allIds, fingerprint, msgs) {
    S.record = {
      conversation_id: S.conv.conversation_id,
      title: S.conv.title,
      hierarchy: res.topics,
      indexed_ids: allIds,
      msgs,
      fingerprint,
      last_indexed: Date.now(),
      message_count: allIds.length,
      provider: res.provider,
      ui_expanded: S.record && S.record.ui_expanded ? S.record.ui_expanded : res.topics.map((n) => n.id),
    };
    S.expanded = new Set(S.record.ui_expanded);
    await CNStorage.saveConversation(S.record);
  }

  async function runJob(label, job) {
    if (S.busy) return;
    S.busy = true;
    hideBanner();
    updateChrome();
    const hadRecord = !!S.record;
    if (!hadRecord) showLoading(label); else showBanner(label);
    try {
      await job();
      hideBanner();
    } catch (e) {
      // The previously saved hierarchy is kept untouched.
      if (hadRecord) { renderRecord(); showBanner(e.message, "error", "Retry", () => refresh()); }
      else showError(e.message);
      return;
    } finally {
      S.busy = false;
      updateChrome();
    }
    renderRecord();
  }

  async function generate() {
    if (!S.conv) return;
    // Always re-extract: the user may have scrolled/loaded more since the last refresh.
    const data = await sendToTab(S.tab.id, { type: "CN_EXTRACT" }).catch(() => null);
    if (data && data.conversation_id === S.conv.conversation_id) S.conv = data;
    const conv = S.conv;
    await runJob(`Organizing ${conv.messages.length} messages…`, async () => {
      const res = await api("/topics/generate", {
        conversation_id: conv.conversation_id,
        messages: messagePayload(conv.messages),
      });
      await saveResult(res, conv.messages.map((m) => m.id), conv.fingerprint, toMsgs(conv.messages));
    });
  }

  async function update() {
    const fresh = newMessages();
    if (!S.record || !fresh.length) return;
    const conv = S.conv, old = S.record;
    await runJob(`Adding ${fresh.length} new message${fresh.length > 1 ? "s" : ""} to the index…`, async () => {
      const res = await api("/topics/update", {
        conversation_id: conv.conversation_id,
        messages: messagePayload(fresh),
        existing_topics: old.hierarchy,
      });
      await saveResult(res, [...new Set([...old.indexed_ids, ...fresh.map((m) => m.id)])], conv.fingerprint,
        { ...(old.msgs || {}), ...toMsgs(fresh) });
    });
  }

  async function loadOlder() {
    if (!S.tab) return;
    $("btn-older").disabled = true;
    showBanner("Scanning the whole chat… (the page will scroll by itself)");
    try {
      const r = await sendToTab(S.tab.id, { type: "CN_LOAD_OLDER" });
      S.suppressAuto = true; // older messages would be appended out of order; prefer a rebuild
      await refresh();
      if (r && r.after > r.before) {
        showBanner(`Found ${r.after - r.before} more message(s). Rebuild the index to include them.`, "warn",
          "Rebuild index", generate);
      } else {
        showBanner("Scan finished. No additional messages were found.");
      }
    } catch (e) {
      showBanner("Couldn't load older messages from the page.", "error");
    }
  }

  // ---------------------------------------------------------------- settings
  async function saveSettingsFromForm() {
    const url = $("set-url").value.trim().replace(/\/+$/, "") || CNStorage.DEFAULTS.backendUrl;
    try { new URL(url); } catch (_) { showBanner("Backend URL is not valid.", "error"); return false; }
    S.settings = { ...S.settings, backendUrl: url, autoUpdate: $("set-auto").checked };
    await CNStorage.saveSettings(S.settings);
    return true;
  }

  // -------------------------------------------------------------------- init
  function scheduleRefresh(ms = 400) {
    clearTimeout(S.reloadTimer);
    S.reloadTimer = setTimeout(refresh, ms);
  }

  async function init() {
    S.settings = await CNStorage.getSettings();
    $("set-url").value = S.settings.backendUrl;
    $("set-auto").checked = S.settings.autoUpdate;

    $("btn-index").addEventListener("click", generate);
    $("btn-update").addEventListener("click", update);
    $("btn-older").addEventListener("click", loadOlder);
    $("btn-refresh").addEventListener("click", async () => {
      hideBanner();
      S.retries = 0;
      const tab = await getActiveTab();
      if (tab && isChat(tab.url)) { try { await sendToTab(tab.id, { type: "CN_RESET" }); } catch (_) { /* ignore */ } }
      S.conv = null; S.record = null;
      await refresh();
    });
    $("filter").addEventListener("input", (e) => { S.filter = e.target.value.trim().toLowerCase(); renderRecord(); });
    $("btn-debug").addEventListener("click", async () => {
      const tab = await getActiveTab();
      if (!tab || !isChat(tab.url)) { showBanner("Open a ChatGPT tab first."); return; }
      try {
        const txt = JSON.stringify(await sendToTab(tab.id, { type: "CN_DIAG" }), null, 1);
        let copied = false;
        try { await navigator.clipboard.writeText(txt); copied = true; } catch (_) { /* clipboard blocked */ }
        const box = stateBox("Diagnostics", copied ? "Copied to clipboard. Paste it to the developer." : "Select all the text below and copy it.");
        box.appendChild(el("pre", "diag", txt));
        setView(box);
      } catch (e) { showBanner("Couldn't read the page for diagnostics.", "error"); }
    });
    $("btn-expand").addEventListener("click", () => setAllExpanded(true));
    $("btn-collapse").addEventListener("click", () => setAllExpanded(false));
    $("btn-save").addEventListener("click", async () => { if (await saveSettingsFromForm()) { showBanner("Settings saved."); checkHealth(); } });
    $("btn-test").addEventListener("click", async () => {
      if (!(await saveSettingsFromForm())) return;
      const h = await checkHealth();
      if (!h) showBanner("Cannot reach the backend. Is it running?", "error");
      else {
        const p = h.providers || {};
        showBanner(p.groq || p.gemini
          ? `Backend OK. Keys configured: ${["groq", "gemini"].filter((n) => p[n]).join(", ")}.`
          : "Backend is running but no API keys are configured in backend/.env.", p.groq || p.gemini ? undefined : "error");
      }
    });

    chrome.tabs.onActivated.addListener(() => scheduleRefresh(150));
    chrome.tabs.onUpdated.addListener((id, info) => {
      if (S.tab && id === S.tab.id && (info.url || info.status === "complete")) scheduleRefresh(800);
    });
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg && msg.type === "CN_CHANGED" && sender.tab && S.tab && sender.tab.id === S.tab.id) scheduleRefresh(200);
    });
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area === "local" && ch["cn:settings"]) CNStorage.getSettings().then((s) => { S.settings = s; });
    });

    showLoading("Reading the conversation…");
    checkHealth();
    await refresh();
  }

  init().catch((e) => showError(String(e && e.message || e)));
})();
