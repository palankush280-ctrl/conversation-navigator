// Local persistence (chrome.storage.local, stays on this computer). Stores the hierarchy plus the
// message text it points to, so full answers can be shown without re-reading the page.
(function (root) {
  "use strict";
  const CONV = "cn:conv:";
  const SETTINGS = "cn:settings";
  const DEFAULTS = { backendUrl: "http://127.0.0.1:8000", autoUpdate: true };

  async function getSettings() {
    const r = await chrome.storage.local.get(SETTINGS);
    return { ...DEFAULTS, ...(r[SETTINGS] || {}) };
  }
  async function saveSettings(s) {
    await chrome.storage.local.set({ [SETTINGS]: { ...(await getSettings()), ...s } });
  }
  async function getConversation(id) {
    const r = await chrome.storage.local.get(CONV + id);
    const rec = r[CONV + id];
    return rec && rec.v === 5 ? rec : null; // older indexes were polluted or lacked full answers
  }
  async function saveConversation(rec) {
    await chrome.storage.local.set({ [CONV + rec.conversation_id]: { ...rec, v: 5 } });
  }
  async function deleteConversation(id) {
    await chrome.storage.local.remove(CONV + id);
  }
  root.CNStorage = { getSettings, saveSettings, getConversation, saveConversation, deleteConversation, DEFAULTS };
})(self);
