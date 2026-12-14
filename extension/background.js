function enableToolbarHandler() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(console.error);
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  enableToolbarHandler();
  if (reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("settings.html#setup") }).catch(console.error);
  }
});
chrome.runtime.onStartup.addListener(enableToolbarHandler);
chrome.action.onClicked.addListener(tab => {
  // Open synchronously with the toolbar gesture. An existing panel also needs a refresh.
  chrome.sidePanel.open({ windowId: tab.windowId }).then(() => {
    return chrome.runtime.sendMessage({ action: "captureCurrentTab", tabId: tab.id, windowId: tab.windowId });
  }).catch(() => {});
});
