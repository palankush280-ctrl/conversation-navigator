// ALL ChatGPT DOM selectors live in this file. If ChatGPT changes its markup, fix SEL here.
(function () {
  "use strict";
  const SEL = {
    message: "[data-message-author-role]",
    domId: "data-message-id",
    role: "data-message-author-role",
    streaming: '[data-testid="stop-button"], button[aria-label*="Stop streaming"], button[aria-label*="Stop generating"]',
  };
  const SKIP_TAGS = new Set(["BUTTON", "SVG", "STYLE", "SCRIPT", "NOSCRIPT", "NAV", "TEXTAREA", "INPUT", "SELECT"]);
  const BLOCK_TAGS = new Set(["P", "DIV", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6",
    "BLOCKQUOTE", "TR", "TABLE", "SECTION", "ARTICLE", "HR"]);

  // cyrb53 string hash -> number
  function hash(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }

  function getConversationId() {
    const m = location.pathname.match(/\/c\/([0-9a-zA-Z-]+)/);
    return m ? m[1] : null;
  }

  function walk(node, out) {
    if (node.nodeType === 3) { out.push(node.nodeValue); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag) || node.getAttribute("role") === "button" || node.classList.contains("sr-only")) return;
    if (node.hasAttribute("data-pill")) return; // citation chips
    if (node.classList.contains("cm-editor")) {
      const content = node.querySelector(".cm-content");
      const lang = (content && content.getAttribute("data-language")) || "";
      const lines = [...node.querySelectorAll(".cm-line")].map((l) => l.textContent);
      out.push("\n```" + lang + "\n" + lines.join("\n") + "\n```\n");
      return;
    }
    if (tag === "PRE") {
      const code = node.querySelector("code");
      const lang = code ? ((code.className || "").match(/language-([\w+#-]+)/) || [])[1] || "" : "";
      const body = (code || node).textContent.replace(/\n+$/, "");
      out.push("\n```" + lang + "\n" + body + "\n```\n");
      return;
    }
    if (tag === "BR") { out.push("\n"); return; }
    const block = BLOCK_TAGS.has(tag);
    if (block) out.push("\n");
    if (tag === "LI") out.push("- ");
    for (const child of node.childNodes) walk(child, out);
    if (tag === "TD" || tag === "TH") out.push(" | ");
    if (block) out.push("\n");
  }

  function elementText(el) {
    const out = [];
    walk(el, out);
    return out.join("").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // Strategies are tried in order; the first one that yields messages wins.
  function roleFromTurn(el, index) {
    const inner = el.querySelector("[" + SEL.role + "]");
    if (inner) return inner.getAttribute(SEL.role);
    const dt = el.getAttribute("data-turn");
    if (dt) return dt;
    const head = (el.querySelector("h5, h6, .sr-only") || {}).textContent || "";
    if (/^\s*you said/i.test(head)) return "user";
    if (/said/i.test(head)) return "assistant";
    return index % 2 === 0 ? "user" : "assistant"; // last resort: turns alternate
  }
  const keyAttr = (el) => el.getAttribute("data-content-search-unit-key") || el.getAttribute("data-chatgpt-search-unit-key") || "";
  function roleFromKey(el) {
    const m = keyAttr(el).match(/:(user|assistant|u|a)$/i);
    if (!m) return null;
    const r = m[1].toLowerCase();
    return r === "u" ? "user" : r === "a" ? "assistant" : r;
  }
  const STRATEGIES = [
    { name: "search-unit-key", sel: "[data-content-search-unit-key], [data-chatgpt-search-unit-key]", role: roleFromKey },
    { name: "message-role", sel: "[data-message-role]", role: (el) => el.getAttribute("data-message-role") },
    { name: "author-role", sel: "[data-message-author-role]", role: (el) => el.getAttribute(SEL.role) },
    { name: "data-turn", sel: "[data-turn]", role: (el) => el.getAttribute("data-turn") },
    { name: "turn-testid", sel: '[data-testid^="conversation-turn-"]', role: roleFromTurn },
    { name: "main-article", sel: "main article", role: roleFromTurn },
  ];

  function domIdOf(el, index, text) {
    const ids = (el.getAttribute("data-chatgpt-search-message-ids") || "").split(/[\s,;]+/)[0];
    return el.getAttribute(SEL.domId)
      || ids
      || keyAttr(el)
      || (el.querySelector("[" + SEL.domId + "]") || el.closest("[" + SEL.domId + "]") || { getAttribute: () => null }).getAttribute(SEL.domId)
      || el.getAttribute("data-turn-id")
      || el.getAttribute("data-testid")
      || `idx-${index}-${hash(text.slice(0, 200))}`;
  }

  // ChatGPT can keep other chats mounted but hidden. Only the visible thread counts.
  function isShown(el) {
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true })) return false;
    } else {
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        if (n.hasAttribute("hidden") || n.hasAttribute("inert")) return false;
        const cs = getComputedStyle(n);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
      }
    }
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.right <= 0 || r.left >= (window.innerWidth || 1e9))) return false; // parked off-screen
    return true;
  }

  function rawMatches(st) {
    try { return [...document.querySelectorAll(st.sel)]; } catch (_) { return []; }
  }

  function acceptable(el, set, requireMain) {
    for (let a = el.parentElement; a; a = a.parentElement) if (set.has(a)) return false; // outermost only
    if (el.closest('nav, aside, [role="navigation"]')) return false; // sidebar / chat list
    if (requireMain && !(document.querySelector("main") || document.body).contains(el)) return false;
    return isShown(el);
  }

  // One logical message can be several consecutive units of the same turn (text, code, ...).
  function groupKey(el, role) {
    const m = keyAttr(el).match(/^(.+):\d+:(?:user|assistant|u|a)$/i);
    return m ? m[1] + "|" + role : null;
  }

  function collectWith(requireMain) {
    for (const st of STRATEGIES) {
      const matched = rawMatches(st);
      const set = new Set(matched);
      const raw = [];
      matched.forEach((el, index) => {
        if (!acceptable(el, set, requireMain)) return;
        const role = st.role(el, index);
        if (role !== "user" && role !== "assistant") return;
        const text = elementText(el);
        if (!text) return;
        raw.push({ el, role, text, index, gk: groupKey(el, role) });
      });
      const items = [], used = new Set();
      let prev = null;
      for (const r of raw) {
        const last = items[items.length - 1];
        if (last && last.role === r.role && last.text === r.text) continue; // exact duplicate in the DOM
        if (prev && r.gk && prev.gk === r.gk) { prev.item.text += "\n\n" + r.text; continue; } // adjacent, same turn+role
        const domId = domIdOf(r.el, r.index, r.text);
        let id = "m" + hash(domId).toString(36).slice(0, 7);
        while (used.has(id)) id += "x";
        used.add(id);
        const item = { id, dom_id: domId, role: r.role, text: r.text, el: r.el };
        items.push(item);
        prev = { gk: r.gk, item };
      }
      if (items.length) return items;
    }
    return [];
  }

  // Collect messages WITH element references (used internally by the navigator).
  function collect() {
    const inMain = collectWith(true); // never read the sidebar; prefer the main area
    return inMain.length ? inMain : collectWith(false);
  }

  function describe(el) {
    if (!el || !el.tagName) return "";
    const names = [...el.attributes].map((a) => a.name).filter((n) => n.startsWith("data-") || ["role", "hidden", "inert", "aria-hidden"].includes(n));
    return el.tagName.toLowerCase() + (names.length ? "[" + names.slice(0, 6).join(",") + "]" : "");
  }

  // Debug report shown/copied from the side panel (only a few characters of text).
  function diagnose() {
    const strategies = {};
    let sample = [];
    for (const st of STRATEGIES) {
      const raw = rawMatches(st);
      strategies[st.name] = `${raw.length} raw / ${raw.filter(isShown).length} visible`;
      if (!sample.length && raw.length) {
        sample = raw.slice(0, 6).map((el) => {
          const chain = [];
          for (let p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) chain.push(describe(p));
          const r = el.getBoundingClientRect();
          return {
            key: keyAttr(el).replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, "<uuid>").slice(0, 60),
            role: st.role(el, 0), visible: isShown(el), inNav: !!el.closest("nav, aside"),
            size: `${Math.round(r.width)}x${Math.round(r.height)}`, chars: (el.textContent || "").length,
            start: (el.textContent || "").trim().slice(0, 25), tag: describe(el), parents: chain,
          };
        });
      }
    }
    const items = collect();
    return {
      url: location.pathname.replace(/[0-9a-f-]{20,}/g, "<id>"),
      collected: items.length,
      roles: items.map((m) => m.role[0]).join(""),
      first: items[0] ? items[0].text.slice(0, 40) : null,
      last: items.length ? items[items.length - 1].text.slice(0, 40) : null,
      strategies, sample,
    };
  }

  function isStreaming() {
    return !!document.querySelector(SEL.streaming);
  }

  function fingerprintOf(messages) {
    return hash(messages.map((m) => `${m.id}:${m.text.length}:${hash(m.text)}`).join("|")).toString(36);
  }

  // ChatGPT virtualizes long chats (only a few turns are mounted), so remember what was seen.
  let cache = [], cacheConv = null;
  let staleIds = new Set(), staleUntil = 0; // old chat's messages may linger briefly after switching chats
  const cacheIndex = (id) => cache.findIndex((m) => m.id === id);

  function mergeIntoCache(items) {
    const conv = getConversationId();
    if (conv !== cacheConv) {
      staleIds = new Set(cache.map((m) => m.id));
      staleUntil = Date.now() + 4000;
      cache = [];
      cacheConv = conv;
    }
    if (Date.now() < staleUntil) items = items.filter((it) => !staleIds.has(it.id));
    let last = -1;
    for (const it of items) {
      const rec = { id: it.id, dom_id: it.dom_id, role: it.role, text: it.text };
      const i = cacheIndex(it.id);
      if (i >= 0) { cache[i] = rec; last = i; continue; }
      let at;
      if (last >= 0) at = last + 1;
      else {
        const nxt = items.find((x) => cacheIndex(x.id) >= 0);
        at = nxt ? cacheIndex(nxt.id) : cache.length;
      }
      cache.splice(at, 0, rec);
      last = at;
    }
    return cache;
  }

  function reset() { cache = []; cacheConv = null; staleIds = new Set(); staleUntil = 0; }

  // Serializable result for the side panel.
  function extractMessages() {
    const messages = mergeIntoCache(collect()).map((m, i) => ({ ...m, order: i }));
    return {
      conversation_id: getConversationId(),
      title: (document.title || "").replace(/\s*[|\-–]\s*ChatGPT.*$/i, "").trim() || "Untitled conversation",
      messages,
      streaming: isStreaming(),
      fingerprint: fingerprintOf(messages),
    };
  }

  window.CN = Object.assign(window.CN || {}, { SEL, hash, getConversationId, elementText, collect, reset, cacheIndex, getCache: () => cache, mergeIntoCache, diagnose, isStreaming, fingerprintOf, extractMessages });
})();
