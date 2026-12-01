export function capturePage() {
  const limit = 120_000;
  const slice = (text, end) => text.slice(0, end).replace(/[\uD800-\uDBFF]$/u, "");
  const excluded = "nav, footer, aside, form, script, style, template, noscript, input, select, textarea, button, iframe, [contenteditable], [role=textbox], [role=navigation], [role=dialog], [hidden], [aria-hidden=true]";
  const candidates = [...document.querySelectorAll("main, [role=main], article, [role=article]")];
  const permitted = element => element && !element.isContentEditable && !element.closest(excluded);
  const structurallyHidden = style => style.display === "none" || style.contentVisibility === "hidden" || style.opacity === "0"
    || (style.visibility === "collapse" && /^table-(?:row|row-group|header-group|footer-group|column|column-group)$/u.test(style.display));
  const closedDisclosure = node => node instanceof HTMLDetailsElement && !node.open;
  const summaries = new WeakMap();

  function isDisclosed(element) {
    const parent = element.parentElement;
    if (!closedDisclosure(parent)) return true;
    if (!summaries.has(parent)) {
      const summary = Array.prototype.find.call(parent.children,
        child => child instanceof HTMLElement && child.localName === "summary");
      summaries.set(parent, summary);
    }
    return element === summaries.get(parent);
  }

  function rendersWithin(element) {
    if (!permitted(element)) return false;
    for (let node = element; node; node = node.parentElement) {
      if (!isDisclosed(node) || structurallyHidden(getComputedStyle(node))) return false;
    }
    return true;
  }

  // checkVisibility and these option names shipped in Chrome 105.
  const eligible = element => rendersWithin(element)
    && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });

  function removeDirectText(element) {
    for (const child of [...element.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE) child.remove();
    }
  }
  // A landmark can be inside an editor or form. Check its ancestors before choosing it.
  const root = candidates.find(node => node.matches("main, [role=main]") && eligible(node))
    ?? candidates.find(eligible)
    // A body can render descendants without a visible box of its own.
    ?? (rendersWithin(document.body) ? document.body : null);
  if (!root) return null;
  const original = root.querySelectorAll("*");
  // Match tree positions before removing navigation, editable and hidden elements.
  const clean = root.cloneNode(true);
  const cleanNodes = clean.querySelectorAll("*");
  for (let i = 0; i < original.length; i++) {
    const node = original[i];
    const copy = cleanNodes[i];
    if (node.matches(excluded) || !isDisclosed(node)) {
      copy.remove();
      continue;
    }
    const style = getComputedStyle(node);
    if (structurallyHidden(style)) {
      copy.remove();
    } else if (style.visibility !== "visible" || closedDisclosure(node)) {
      // A descendant may override inherited visibility, so keep the element structure.
      if (node.tagName === "IMG") {
        copy.remove();
      } else {
        removeDirectText(copy);
      }
    }
  }
  if (getComputedStyle(root).visibility !== "visible" || closedDisclosure(root)) removeDirectText(clean);
  const normalize = text => text.replace(/\s+/gu, " ").trim();
  const escapeMarkdown = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_{}\[\]()#!|~]/g, "\\$&");
  function inlineMarkdown(node) {
    if (node.nodeType === Node.TEXT_NODE) return escapeMarkdown(node.nodeValue);
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (node.tagName === "IMG") return " " + escapeMarkdown(node.alt || "") + " ";
    if (node.tagName === "BR") return " ";
    if (node.tagName === "A" && node.hasAttribute("href")) {
      const label = escapeMarkdown(normalize(node.textContent));
      try {
        const url = new URL(node.getAttribute("href"), document.baseURI);
        if (label && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
            && url.href.length <= 3000) {
          // CommonMark decodes character references inside link destinations.
          const destination = url.href.replace(/\\/g, "%5C").replace(/</g, "%3C").replace(/>/g, "%3E").replace(/&/g, "&amp;");
          return `[${label}](<${destination}>)`;
        }
      } catch {
        // Keep the visible label when a link destination is invalid.
      }
    }
    return [...node.childNodes].map(inlineMarkdown).join("");
  }
  const blocks = [];
  let size = 0;
  let markdownSize = 0;
  let truncated = false;
  let linksTruncated = false;
  function add(kind, text, level = 0, id = "", markdown = "") {
    if (!text || truncated) return;
    const remaining = limit - size;
    if (remaining <= 0 || blocks.length >= 1500) {
      truncated = true;
      return;
    }
    const block = { kind, text: slice(text, remaining), level, id: slice(id, 300) };
    if (markdown && markdown !== text && text.length <= remaining && markdownSize + markdown.length <= limit) {
      block.markdown = markdown;
      markdownSize += markdown.length;
    } else if (markdown.includes("](<")) {
      linksTruncated = true;
    }
    blocks.push(block);
    size += text.length + 1;
    truncated = size > limit;
  }

  function trimCodeBlock(text) {
    text = text.replace(/\r\n?/gu, "\n");
    const firstContent = text.search(/\S/u);
    if (firstContent < 0) return "";
    const start = text.lastIndexOf("\n", firstContent) + 1;
    const end = text.indexOf("\n", text.trimEnd().length);
    if (end < 0) return text.slice(start);
    return text.slice(start, end);
  }

  const blockTags = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT",
    "FIGCAPTION", "FIGURE", "HEADER", "MAIN", "OL", "P", "SECTION", "UL"]);
  function walk(element) {
    let inline = "";
    let markdown = "";
    function flush() {
      add("text", normalize(inline), 0, "", normalize(markdown));
      inline = "";
      markdown = "";
    }
    for (const node of element.childNodes) {
      if (truncated) break;
      if (node.nodeType === Node.TEXT_NODE) {
        inline += node.nodeValue;
        markdown += inlineMarkdown(node);
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) {
        flush();
        // A generic wrapper ID is not the address of every heading it contains.
        const parent = node.parentElement;
        const sectionId = parent.matches("section, [role=region]") && parent.firstElementChild === node ? parent.id : "";
        const text = normalize(node.textContent);
        add("heading", slice(text, 500), Number(tag[1]), node.id || sectionId,
          text.length <= 500 ? normalize(inlineMarkdown(node)) : "");
      } else if (tag === "PRE" || node.getAttribute("role") === "code") {
        flush();
        add("code", trimCodeBlock(node.textContent));
      } else if (tag === "LI") {
        flush();
        const children = [...node.childNodes].filter(child => !["UL", "OL"].includes(child.nodeName));
        add("list", normalize(children.map(child => child.textContent).join(" ")),
          0, "", normalize(children.map(inlineMarkdown).join(" ")));
        node.querySelectorAll(":scope > ul, :scope > ol").forEach(walk);
      } else if (tag === "TABLE") {
        flush();
        const caption = node.querySelector(":scope > caption");
        if (caption) add("text", normalize(caption.textContent), 0, "", normalize(inlineMarkdown(caption)));
        for (const row of node.querySelectorAll("tr")) {
          if (row.closest("table") !== node) continue;
          const cells = [...row.cells];
          const text = cells.map(cell => normalize(cell.textContent)
            || normalize([...cell.querySelectorAll("img[alt]")].map(image => image.alt).join(" ")));
          if (!text.some(Boolean)) continue;
          const previous = blocks.length;
          add("text", text.join(" | "), 0, "", cells.map(cell => normalize(inlineMarkdown(cell))).join(" | "));
          if (blocks.length > previous && cells.length && cells.every(cell => cell.tagName === "TH")) blocks.at(-1).tableHeader = true;
        }
      } else if (tag === "BR") {
        flush();
      } else if (blockTags.has(tag)) {
        flush();
        walk(node);
      } else if (tag === "IMG") {
        inline += node.alt ? " " + node.alt + " " : "";
        markdown += inlineMarkdown(node);
      } else {
        // Inline formatting does not make a new paragraph.
        inline += node.textContent;
        markdown += inlineMarkdown(node);
      }
    }
    flush();
  }
  walk(clean);
  const url = new URL(location.href);
  url.username = "";
  url.password = "";
  return {
    title: slice((document.title || location.hostname).trim(), 500),
    url: url.href,
    lang: document.documentElement.lang,
    blocks,
    truncated,
    linksTruncated,
  };
}
