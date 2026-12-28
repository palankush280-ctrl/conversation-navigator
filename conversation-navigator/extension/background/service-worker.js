// Service worker: lifecycle only. Clicking the toolbar icon opens the side panel.
function enablePanelOnClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((e) => console.error("[CN] setPanelBehavior failed", e));
}
chrome.runtime.onInstalled.addListener(enablePanelOnClick);
chrome.runtime.onStartup.addListener(enablePanelOnClick);

// Message coordination: lets the side panel verify the worker is alive.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "CN_PING_WORKER") {
    sendResponse({ ok: true });
  }
  return false;
});
