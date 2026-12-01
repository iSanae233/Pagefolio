export function passageURL(pageURL, { id = "", quote = "" } = {}) {
  const url = new URL(pageURL);
  const currentFragment = url.hash.slice(1).split(":~:", 1)[0];
  const routedPage = /^[/!]/u.test(currentFragment);
  const fragment = id && !routedPage ? encodeURIComponent(id) : currentFragment;
  const normalized = quote.replace(/\s+/gu, " ").trim();
  let snippet = Array.from(normalized).slice(0, 160).join("");
  if (snippet.length < normalized.length && snippet.lastIndexOf(" ") > 50) {
    snippet = snippet.slice(0, snippet.lastIndexOf(" "));
  }
  const directive = snippet ? ":~:text=" + encodeURIComponent(snippet).replace(/-/g, "%2D") : "";
  url.hash = fragment + directive;
  if (url.href.length > 3000) url.hash = fragment;
  if (url.href.length > 3000 && !routedPage) url.hash = "";
  return url.href;
}

export function readPageSelection() {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const node = range.commonAncestorContainer;
  const container = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  const privateInput = "form, input, textarea, select, [contenteditable], [role=textbox]";
  if (!container || container.isContentEditable || container.closest(privateInput) || range.cloneContents().querySelector(privateInput)) return null;
  const text = selection.toString().trim();
  if (!text) return null;
  const url = new URL(location.href);
  if (!["https:", "http:"].includes(url.protocol)) return null;
  url.username = "";
  url.password = "";
  return {
    text: text.slice(0, 12000).replace(/[\uD800-\uDBFF]$/u, ""),
    truncated: text.length > 12000,
    title: document.title.trim().slice(0, 500).replace(/[\uD800-\uDBFF]$/u, ""),
    url: url.href,
    id: Array.from(container.closest("[id]")?.id ?? "").slice(0, 300).join(""),
  };
}

export function pageIdentity(address) {
  const url = new URL(address);
  const fragment = url.hash.split(":~:", 1)[0];
  const route = /^#(?:\/|!)/u.test(fragment) ? fragment : "";
  return url.origin + url.pathname + url.search + route;
}

export function savedPassage(url) {
  const fragment = new URL(url).hash.slice(1);
  const [anchor, directive = ""] = fragment.split(":~:", 2);
  const decode = value => {
    try {
      return decodeURIComponent(value);
    } catch {
      return "";
    }
  };
  return {
    id: /^[/!]/u.test(anchor) ? "" : decode(anchor),
    quote: decode(directive.split("&").find(part => part.startsWith("text="))?.slice(5) ?? ""),
  };
}

// Passed to scripting.executeScript, so this function has no outside dependencies.
export function locatePassage(expectedPage, { id, quote }) {
  const fragment = location.hash.split(":~:", 1)[0];
  const route = /^#(?:\/|!)/u.test(fragment) ? fragment : "";
  if (location.origin + location.pathname + location.search + route !== expectedPage) return "differentPage";

  // Match the content exclusions in capturePage.
  const ignored = "nav, footer, aside, form, script, style, template, noscript, input, select, textarea, button, iframe, [contenteditable], [role=textbox], [role=navigation], [role=dialog], [hidden], [aria-hidden=true]";
  const permitted = element => element && !element.isContentEditable && !element.closest(ignored);
  const styles = new WeakMap();
  const rendered = new WeakMap();
  const summaries = new WeakMap();
  function styleOf(element) {
    if (!styles.has(element)) styles.set(element, getComputedStyle(element));
    return styles.get(element);
  }

  function renderedAncestors(target) {
    let child = target.nodeType === Node.TEXT_NODE ? target : null;
    const visited = [];
    let allowed = true;
    for (let node = child ? target.parentElement : target; node; child = node, node = node.parentElement) {
      if (child && node instanceof HTMLDetailsElement && !node.open) {
        if (!summaries.has(node)) {
          const summary = Array.prototype.find.call(node.children,
            element => element instanceof HTMLElement && element.localName === "summary");
          summaries.set(node, summary);
        }
        if (child !== summaries.get(node)) {
          allowed = false;
          break;
        }
      }
      if (rendered.has(node)) {
        allowed = rendered.get(node);
        break;
      }
      visited.push(node);
      const style = styleOf(node);
      if (style.display === "none" || style.opacity === "0" || style.contentVisibility === "hidden"
          || (style.visibility === "collapse"
            && /^table-(?:row|row-group|header-group|footer-group|column|column-group)$/u.test(style.display))) {
        allowed = false;
        break;
      }
    }
    for (const element of visited) rendered.set(element, allowed);
    return allowed;
  }

  // Both options are supported from Chrome 105.
  const visible = element => permitted(element) && element.checkVisibility({
    checkVisibilityCSS: true, checkOpacity: true,
  }) && renderedAncestors(element);

  function textTarget(node) {
    const parent = node.parentElement;
    if (!permitted(parent)) return null;
    const style = styleOf(parent);
    if (style.visibility !== "visible" || !renderedAncestors(node)) return null;
    if (style.display !== "contents") return parent;
    // Text inside a boxless element can still paint. Scroll its enclosing box.
    const range = document.createRange();
    range.selectNodeContents(node);
    if (![...range.getClientRects()].some(rect => rect.height)) return null;
    let target = parent.parentElement;
    while (target && styleOf(target).display === "contents") target = target.parentElement;
    return target;
  }

  const anchor = id ? document.getElementById(id) : null;
  const needle = quote?.replace(/\s+/gu, " ").trim();
  const blocks = "p, li, dd, dt, pre, blockquote, td, th, figcaption, h1, h2, h3, h4, h5, h6";
  function findVisibleText(block) {
    if (!permitted(block) || !renderedAncestors(block)) return null;
    // Preserve DOM whitespace around skipped text and honor CSS block boundaries.
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const offsets = [];
    const boundaries = new WeakMap();
    // Only the trailing characters can participate in a match across text nodes.
    const overlap = Math.max(1, needle.length - 1);
    let text = "";
    let start = 0;
    let previousBoundary;
    let previousText;
    let breakContainer;
    const inlineLayout = /^(?:inline(?:$|[- ])|contents$|ruby)/u;
    function boundary(element) {
      if (element === block) return block;
      if (boundaries.has(element)) return boundaries.get(element);
      const display = styleOf(element).display;
      const result = inlineLayout.test(display) ? boundary(element.parentElement) : element;
      boundaries.set(element, result);
      return result;
    }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (previousText) {
          const style = styleOf(node);
          const breaksLine = node.tagName === "BR" ? style.visibility === "visible"
            : !inlineLayout.test(style.display) && style.display !== "none"
              && style.float === "none" && !/^(?:absolute|fixed)$/u.test(style.position);
          if (breaksLine && renderedAncestors(node)) {
            let scope = node.parentElement;
            while (scope !== block && !/^inline[- ]/u.test(styleOf(scope).display)) scope = scope.parentElement;
            if (scope.contains(previousText)) breakContainer = scope;
          }
        }
        continue;
      }
      const element = textTarget(node);
      if (!element) continue;
      const currentBoundary = boundary(node.parentElement);
      if (text && !text.endsWith(" ") && (breakContainer?.contains(node) || previousBoundary !== currentBoundary)) text += " ";
      let value = node.nodeValue.replace(/\s+/gu, " ");
      if (text.endsWith(" ") && value.startsWith(" ")) value = value.slice(1);
      if (!value) continue;
      offsets.push({ start: start + text.length, element });
      text += value;
      const found = text.indexOf(needle);
      if (found >= 0) return offsets.findLast(part => part.start <= start + found).element;
      if (text.length > overlap) {
        start += text.length - overlap;
        text = text.slice(-overlap);
        const first = offsets.findLastIndex(part => part.start <= start);
        if (first > 0) offsets.splice(0, first);
      }
      previousBoundary = currentBoundary;
      previousText = node;
      breakContainer = null;
    }
    return null;
  }

  let match;
  let bestRank = 0;
  if (needle) {
    const candidates = [...document.querySelectorAll("main, [role=main], article, [role=article]")];
    // Match the capture root precedence: prefer main landmarks over articles.
    const root = candidates.find(node => node.matches("main, [role=main]") && visible(node))
      ?? candidates.find(visible)
      ?? (permitted(document.body) ? document.body : null);
    // Hidden text can interrupt a word and CSS can add spaces absent from the DOM.
    // Reject unrelated blocks without asking Chrome to compute their layout.
    const characters = Array.from(needle.replace(/\s+/gu, ""));
    function couldContainQuote(text) {
      let offset = 0;
      for (const character of characters) {
        const index = text.indexOf(character, offset);
        if (index === -1) return false;
        offset = index + character.length;
      }
      return true;
    }
    const paragraphs = root?.querySelectorAll(blocks + ", div") ?? [];
    for (const candidate of paragraphs) {
      if (!couldContainQuote(candidate.textContent)) continue;
      if (candidate.tagName === "DIV" && candidate.querySelector(blocks + ", div")) continue;
      const candidateTarget = findVisibleText(candidate);
      if (!candidateTarget) continue;
      const nearAnchor = !anchor || anchor.contains(candidateTarget)
        || (anchor.compareDocumentPosition(candidateTarget) & Node.DOCUMENT_POSITION_FOLLOWING);
      // Prefer a literal rendered match while retaining captures based on DOM text.
      const exact = candidate.innerText?.replace(/\s+/gu, " ").includes(needle);
      const rank = (nearAnchor ? 2 : 0) + (exact ? 2 : 1);
      if (rank > bestRank) {
        bestRank = rank;
        match = candidateTarget;
      }
      if (bestRank === 4) break;
    }
  }

  const target = match ?? (visible(anchor) ? anchor : null);
  if (!target) return "notFound";
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
  const outline = "2px solid #f2c74d";
  target.animate(reducedMotion ? [{ outline, outlineOffset: "4px" }, { outline, outlineOffset: "4px" }]
    : [{ outline, outlineOffset: "4px" }, { outline: "2px solid transparent", outlineOffset: "4px" }],
  { duration: 1800 });
  return match || !needle ? "located" : "section";
}
