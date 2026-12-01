export function buildOverview(page) {
  const groups = [{ title: "", id: "", points: [] }];
  const seen = new Set();
  const headings = page.blocks.filter(block => block.kind === "heading" && block.level > 1);
  const levels = new Set([...new Set(headings.map(block => block.level))].sort().slice(0, 2));
  const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

  for (const block of page.blocks) {
    if (block.kind === "heading" && levels.has(block.level)) {
      if (groups.length >= 19) break;
      groups.push({ title: block.text, id: block.id || "", level: block.level, points: [], targets: [] });
    } else if (block.kind === "text" || block.kind === "list") {
      const points = groups.at(-1).points;
      for (const { segment } of segmenter.segment(block.text)) {
        const sentence = segment.trim();
        if (!sentence || seen.has(sentence)) continue;
        if (points.length >= 3) break;
        seen.add(sentence);
        points.push(sentence.length > 270 ? sentence.slice(0, 269).replace(/[\uD800-\uDBFF]$/u, "") + "…" : sentence);
        const group = groups.at(-1);
        group.targets?.push({ id: group.id, quote: sentence });
      }
    }
  }

  const lead = groups.shift().points;
  if (groups.length && !lead.length) lead.push(...(groups.find(group => group.points.length)?.points.slice(0, 1) ?? []));
  return { lead, sections: groups };
}

function indentCode(text) {
  return text.split(/\r\n?|\n/u).map(line => "    " + line).join("\n");
}

export function toDocument(page) {
  return page.blocks.map(({ kind, level, text, tableHeader }) => {
    if (kind === "heading") return "#".repeat(level) + " " + text;
    if (kind === "list") return "- " + text;
    if (kind === "code") return indentCode(text);
    if (tableHeader) return "Table columns: " + text;
    return text;
  }).join("\n\n");
}

// Keep the payload below the connector's 150,000-character limit after formatting.
export function summaryInput(body, language) {
  const limit = 120_000;
  if (body.length <= limit) return { body, truncated: false };
  const marker = language === "en" ? "\n\n[Middle of page omitted]\n\n" : "\n\n[正文中间部分已省略]\n\n";
  const head = body.slice(0, 80_000).replace(/[\uD800-\uDBFF]$/u, "");
  const tail = body.slice(-(limit - head.length - marker.length)).replace(/^[\uDC00-\uDFFF]/u, "");
  return { body: head + marker + tail, truncated: true };
}

function archiveText(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/[\\`*_{}\[\]()#!|~]/g, "\\$&");
}

function escapeMarkdownBlockStart(text) {
  return text.replace(/^(\d{1,9})\.(?=\s|$)/u, "$1\\.").replace(/^[-+]/u, "\\$&");
}

function archiveCode(text) {
  const code = text.replace(/\r\n?/gu, "\n");
  const lengths = { "`": 3, "~": 3 };
  // Only a line consisting of a delimiter can close a code block.
  for (const [, run] of code.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*$/gmu)) {
    lengths[run[0]] = Math.max(lengths[run[0]], run.length + 1);
  }
  const marker = lengths["`"] <= lengths["~"] ? "`" : "~";
  const fence = marker.repeat(lengths[marker]);
  return fence + "text\n" + code + (code.endsWith("\n") ? "" : "\n") + fence;
}

export function toArchivedDocument(page) {
  const limit = 140000;
  const parts = [];
  let length = 0;
  let truncated = false;
  const url = new URL(page.url);
  const documentRoute = /^#(?:\/|!)/u.test(url.hash);
  for (const block of page.blocks) {
    const { kind, level, text, id } = block;
    let part;
    if (kind === "code") {
      part = archiveCode(text);
    } else if (kind === "heading") {
      part = "#".repeat(level) + " " + (block.markdown || archiveText(text));
      if (id && !documentRoute) {
        url.hash = encodeURIComponent(id);
        const destination = url.href.replace(/\\/g, "%5C").replace(/</g, "%3C").replace(/>/g, "%3E").replace(/&/g, "&amp;");
        part += ` [原文章节](<${destination}>)`;
      }
    } else {
      part = (kind === "list" ? "- " : "") + escapeMarkdownBlockStart(block.markdown || archiveText(text));
    }
    if (length + part.length + 2 > limit) {
      const budget = Math.floor((limit - length - 10) / 6);
      if (budget > 0) {
        const prefix = text.slice(0, budget).replace(/[\uD800-\uDBFF]$/u, "");
        parts.push(kind === "code" ? archiveCode(prefix)
          : escapeMarkdownBlockStart(archiveText(prefix)));
      }
      truncated = true;
      break;
    }
    parts.push(part);
    length += part.length + 2;
  }
  return { body: parts.join("\n\n"), truncated, linksTruncated: Boolean(page.linksTruncated) };
}

export function overviewMarkdown({ lead, sections }) {
  return [...lead, ...sections.map(section => [
    "#".repeat(section.level) + " " + section.title,
    ...section.points.map(point => "- " + point),
  ].join("\n"))].join("\n\n");
}

export function verifiedTargets(page, overview) {
  const normalize = text => text.replace(/\s+/gu, " ").trim();
  let heading = "";
  const paragraphs = page.blocks.map(block => {
    if (block.kind === "heading") heading = block.id;
    return { id: heading, text: normalize(block.text) };
  });
  return {
    ...overview,
    sections: overview.sections.map(section => ({
      ...section,
      targets: (section.quotes ?? []).map(raw => {
        const quote = normalize(raw);
        if (quote.length < 8) return null;
        const match = paragraphs.find(paragraph => paragraph.text.includes(quote));
        return match ? { id: match.id, quote } : null;
      }),
    })),
  };
}
