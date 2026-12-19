// Opens the manager, or focuses the existing one (one per profile, so there is a
// single in-memory database to save). With "incognito": "split",
// a separate instance of this worker runs for private windows, so a private
// window gets its own manager tab and never sees regular-window tabs.

const MANAGER_URL = chrome.runtime.getURL('manager.html');

chrome.action.onClicked.addListener(async (clickedTab) => {
  try {
    const open = await chrome.tabs.query({ url: MANAGER_URL });
    // Belt and braces: never jump between private and regular windows.
    const existing = open.find(t => t.incognito === clickedTab.incognito);
    if (existing) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
      return;
    }
    await chrome.tabs.create({ url: MANAGER_URL, windowId: clickedTab.windowId, index: 0 });
  } catch (err) {
    console.error('Tab DB Manager: could not open manager:', err?.message);
  }
});
