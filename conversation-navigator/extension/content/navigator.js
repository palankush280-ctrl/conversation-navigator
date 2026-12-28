// Click-to-scroll and "load older messages" helpers.
(function () {
  "use strict";
  const CN = window.CN;
  const STYLE_ID = "cn-highlight-style";

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = `.cn-highlight{box-shadow:0 0 0 3px #10a37f,0 0 18px 4px rgba(16,163,127,.45)!important;border-radius:12px;transition:box-shadow .3s ease}`;
    document.head.appendChild(st);
  }

  function scrollParent(el) {
    for (let p = el && el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement || document.documentElement;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function flash(el) {
    ensureStyle();
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.add("cn-highlight");
    setTimeout(() => el.classList.remove("cn-highlight"), 2200);
  }

  // Scroll to the first id that can be shown. If the message is known but not mounted
  // (virtualized list), scroll toward it until it appears.
  async function scrollToMessage(messageIds) {
    const tryNow = () => {
      const byId = new Map(CN.collect().map((m) => [m.id, m]));
      for (const id of messageIds) { const hit = byId.get(id); if (hit) { flash(hit.el); return id; } }
      return null;
    };
    let found = tryNow();
    if (found) return { ok: true, found_id: found };

    const targetId = messageIds.find((id) => CN.cacheIndex(id) >= 0);
    if (!targetId) return { ok: false, reason: "not_loaded" };
    const target = CN.cacheIndex(targetId);
    for (let i = 0; i < 14; i++) {
      const vis = CN.collect().map((m) => CN.cacheIndex(m.id)).filter((x) => x >= 0).sort((a, b) => a - b);
      const first = CN.collect()[0];
      const box = scrollParent(first && first.el);
      const total = Math.max(CN.getCache().length, 1);
      if (!vis.length) box.scrollTop = (target / total) * box.scrollHeight;
      else {
        const mid = vis[Math.floor(vis.length / 2)];
        const rows = Math.max(vis.length, 1);
        box.scrollTop += Math.sign(target - mid) * box.clientHeight * Math.max(0.6, Math.abs(target - mid) / rows) * 0.9;
      }
      await sleep(550);
      found = tryNow();
      if (found) return { ok: true, found_id: found };
    }
    return { ok: false, reason: "not_loaded" };
  }

  // Scroll through the whole chat (top -> bottom) so every message is seen once and remembered.
  async function loadOlder() {
    const before = CN.extractMessages().messages.length;
    const first = CN.collect()[0];
    if (!first) return { before: 0, after: 0 };
    const box = scrollParent(first.el);
    const saved = box.scrollTop;
    box.scrollTop = 0;
    await sleep(900);
    for (let i = 0; i < 20; i++) { // reach the very top (older history may lazy-load)
      const h = box.scrollHeight;
      box.scrollTop = 0;
      await sleep(700);
      if (box.scrollHeight === h) break;
    }
    CN.mergeIntoCache(CN.collect());
    for (let guard = 0; guard < 400; guard++) { // sweep downward
      const prev = box.scrollTop;
      box.scrollTop = prev + box.clientHeight * 0.7;
      await sleep(450);
      CN.mergeIntoCache(CN.collect());
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4 || box.scrollTop === prev) break;
    }
    box.scrollTop = saved;
    return { before, after: CN.extractMessages().messages.length };
  }

  CN.scrollToMessage = scrollToMessage;
  CN.loadOlder = loadOlder;
})();
