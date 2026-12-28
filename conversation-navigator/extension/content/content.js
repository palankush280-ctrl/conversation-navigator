// Entry point: message handling + MutationObserver (debounced) for change notifications.
(function () {
  "use strict";
  if (window.__cnContentLoaded) return; // guard against double injection
  window.__cnContentLoaded = true;
  const CN = window.CN;
  const DEBOUNCE_MS = 3000;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return false;
    try {
      switch (msg.type) {
        case "CN_PING":
          sendResponse({ ok: true });
          return false;
        case "CN_EXTRACT":
          sendResponse(CN.extractMessages());
          return false;
        case "CN_RESET":
          CN.reset();
          sendResponse({ ok: true });
          return false;
        case "CN_DIAG":
          sendResponse(CN.diagnose());
          return false;
        case "CN_SCROLL":
          CN.scrollToMessage(msg.message_ids || []).then(sendResponse, (e) => sendResponse({ error: String(e) }));
          return true; // async response
        case "CN_LOAD_OLDER":
          CN.loadOlder().then(sendResponse, (e) => sendResponse({ error: String(e) }));
          return true; // async response
      }
    } catch (e) {
      sendResponse({ error: String(e) });
    }
    return false;
  });

  let timer = null;
  let last = { conv: CN.getConversationId(), fp: null };

  function notify() {
    timer = null;
    if (CN.isStreaming()) { schedule(); return; } // wait until the reply has finished
    const data = CN.extractMessages();
    if (data.conversation_id === last.conv && data.fingerprint === last.fp) return;
    last = { conv: data.conversation_id, fp: data.fingerprint };
    try {
      chrome.runtime.sendMessage({
        type: "CN_CHANGED",
        conversation_id: data.conversation_id,
        count: data.messages.length,
        fingerprint: data.fingerprint,
      }).catch(() => {}); // side panel may be closed
    } catch (_) { /* extension reloaded: context invalidated */ }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(notify, DEBOUNCE_MS);
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
})();
