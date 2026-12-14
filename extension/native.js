export const HOST = "local.pagefolio.codex";

// Only pre-protocol releases need a version allowlist.
export function supportsConnector(info) {
  if (!info || typeof info.version !== "string" || !info.version) return false;
  if (info.protocolVersion === undefined) return ["1.1.0", "1.2.0"].includes(info.version);
  return info.protocolVersion === 1;
}

export function connectorIssue(info) {
  if (!supportsConnector(info)) return "connectorUpgrade";
  if (info.codexAvailable === false) return "codexMissing";
  if (!info.scope) return "scopeMissing";
  return null;
}

export function connectReader(scope) {
  const port = chrome.runtime.connectNative(HOST);
  let waiting;
  let closed = false;
  function request(message) {
    if (closed || waiting) return Promise.reject(new Error("Reader closed or busy"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting = undefined;
        closed = true;
        reject(new Error("Reader timed out"));
        port.disconnect();
      }, 35000);
      waiting = { resolve, reject, timer };
      try { port.postMessage(message); }
      catch (error) {
        clearTimeout(timer);
        waiting = undefined;
        reject(error);
      }
    });
  }
  port.onMessage.addListener(response => {
    const pending = waiting;
    if (!pending) return;
    waiting = undefined;
    clearTimeout(pending.timer);
    if (response?.ok) pending.resolve(response.data);
    else pending.reject(new Error("Reader request failed"));
  });
  port.onDisconnect.addListener(() => {
    closed = true;
    if (waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error("Reader disconnected"));
      waiting = undefined;
    }
  });
  return {
    ready: request({ action: "readSessionBegin", scope }),
    request,
    close() {
      if (!closed) {
        closed = true;
        port.disconnect();
      }
    },
  };
}

export async function transferFile(action, context, file, maxBytes) {
  if (file.size > maxBytes || !file.size) throw new Error("File size out of bounds");
  const port = chrome.runtime.connectNative(HOST);
  let finished = false;
  const response = new Promise((resolve, reject) => {
    port.onMessage.addListener(message => {
      finished = true;
      if (message?.ok) resolve(message.data);
      else reject(new Error(message?.error || "Transfer failed"));
    });
    port.onDisconnect.addListener(() => {
      if (!finished) reject(new Error("Transfer disconnected"));
    });
  });
  // Handle rejection promptly while reading the selected file.
  response.catch(() => {});
  try {
    port.postMessage({ action, ...context, title: file.name });
    for (let offset = 0; offset < file.size; offset += 320 * 1024) {
      if (finished) break;
      const bytes = new Uint8Array(await file.slice(offset, offset + 320 * 1024).arrayBuffer());
      let binary = "";
      for (let index = 0; index < bytes.length; index += 16384) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
      }
      port.postMessage({ action: "fileChunk", data: btoa(binary) });
    }
    if (!finished) port.postMessage({ action: "fileCommit" });
    return await response;
  } finally {
    port.disconnect();
  }
}
