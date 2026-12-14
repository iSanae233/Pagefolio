// This function is injected only after the user explicitly requests loaded captions.
// Chrome keeps cues for already-loaded text tracks; do not fetch tracks or change their mode.
export function captureLoadedCaptions() {
  const videos = [...document.querySelectorAll("video")].filter(node =>
    node.getBoundingClientRect().width && node.getBoundingClientRect().height &&
    node.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }));
  const tracks = videos.flatMap(video => [...video.textTracks]).filter(item =>
    ["captions", "subtitles"].includes(item.kind) && item.mode !== "disabled" && item.cues?.length);
  const track = tracks.find(item => item.mode === "showing") ?? tracks[0];
  if (!track) return null;
  const timestamp = seconds => {
    const milliseconds = Math.round(seconds * 1000);
    const hours = Math.floor(milliseconds / 3600000);
    const minutes = Math.floor(milliseconds / 60000) % 60;
    const secondsPart = Math.floor(milliseconds / 1000) % 60;
    return [hours, minutes, secondsPart].map(value => String(value).padStart(2, "0")).join(":")
      + "." + String(milliseconds % 1000).padStart(3, "0");
  };
  const parts = ["WEBVTT"];
  let length = 0;
  for (const cue of track.cues) {
    if (!Number.isFinite(cue.startTime) || !Number.isFinite(cue.endTime) || typeof cue.text !== "string") continue;
    const part = timestamp(cue.startTime) + " --> " + timestamp(cue.endTime) + "\n" + cue.text;
    if (length + part.length > 300000) break;
    parts.push(part);
    length += part.length;
  }
  return parts.length > 1 ? { text: parts.join("\n\n"), url: location.href, title: document.title.slice(0, 480) } : null;
}

export function documentText(entry) {
  return entry.sections.map(section => section.label + "\n" + section.text).join("\n\n");
}

// Load PDF.js only for a selected file. The worker and library ship in the extension.
export async function pdfText(file) {
  if (!file.size || file.size > 50 * 1024 * 1024) throw new Error("PDF size");
  const pdf = await import("./vendor/pdfjs/pdf.min.mjs");
  pdf.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false, useWasm: false, useWorkerFetch: false, disableFontFace: true,
  });
  try {
    const doc = await task.promise;
    const sections = [];
    let remaining = 120000;
    let truncated = doc.numPages > 1500;
    for (let n = 1; n <= Math.min(doc.numPages, 1500); n++) {
      if (!remaining) { truncated = true; break; }
      const page = await doc.getPage(n);
      const {items} = await page.getTextContent();
      const text = items.map(item => (item.str || "") + (item.hasEOL ? "\n" : "")).join("").trim();
      page.cleanup();
      if (!text) continue;
      const kept = text.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, "");
      if (kept) sections.push({label: "Page " + n, text: kept});
      if (kept.length < text.length) { truncated = true; break; }
      remaining -= kept.length;
    }
    if (!sections.length) throw new Error("Empty PDF");
    return {sections, truncated};
  } finally {
    await task.destroy();
  }
}
