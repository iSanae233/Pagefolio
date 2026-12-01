// Injected in Chrome's isolated world after Pagefolio reads an authorized page.
export function installSelectionClipper() {
  if (globalThis.__pagefolioSelectionClipper) return;
  globalThis.__pagefolioSelectionClipper = true;

  const host = document.createElement("pagefolio-selection");
  host.hidden = true;
  host.style.cssText = "position:fixed;z-index:2147483646;display:none;";
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    button {
      background:#5142a7; color:#fff; border:1px solid #fff4; border-radius:7px;
      padding:5px 10px; min-height:30px; font:600 12px/1.3 system-ui,sans-serif;
      box-shadow:0 2px 8px #21194338; cursor:pointer; white-space:nowrap;
    }
    button:focus-visible { outline:2px solid #a995f5; outline-offset:2px; }
    @media (prefers-color-scheme:dark) {
      button { background:#c6b5fb; color:#20173d; border-color:#fff4; }
    }
  `);
  shadow.adoptedStyleSheets = [sheet];
  const button = document.createElement("button");
  button.type = "button";
  shadow.append(button);

  const privateInput = "input, textarea, select, form, [contenteditable], [role=textbox], [aria-hidden=true]";
  let sequence = 0;
  let timer;
  function hide() {
    host.hidden = true;
    host.style.display = "none";
  }

  async function show(version) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const container = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    const rect = range.getBoundingClientRect();
    if (!container || container.closest(privateInput) || !rect.width || !rect.height
        || rect.bottom < 0 || rect.top > window.innerHeight) return;
    try {
      const response = await chrome.runtime.sendMessage({ action: "selectionClipStatus" });
      if (version !== sequence || selection.isCollapsed || !response?.label) return;
      button.textContent = response.label;
      if (!host.isConnected) document.documentElement.append(host);
      host.hidden = false;
      host.style.display = "block";
      const { width, height } = host.getBoundingClientRect();
      host.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)) + "px";
      const above = rect.top - height - 7;
      host.style.top = (above >= 8 ? above : Math.max(8, Math.min(rect.bottom + 7, window.innerHeight - height - 8))) + "px";
    } catch {
      // The side panel may have closed since this page was captured.
    }
  }

  document.addEventListener("selectionchange", () => {
    hide();
    clearTimeout(timer);
    const version = ++sequence;
    timer = window.setTimeout(() => show(version), 100);
  });
  const dismiss = () => {
    ++sequence;
    clearTimeout(timer);
    hide();
  };
  document.addEventListener("scroll", dismiss, { capture: true, passive: true });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") dismiss();
  });
  button.addEventListener("pointerdown", event => event.preventDefault());
  button.addEventListener("click", event => {
    if (!event.isTrusted) return;
    dismiss();
    chrome.runtime.sendMessage({ action: "selectionClipStart" }).catch(() => {});
  });
}
