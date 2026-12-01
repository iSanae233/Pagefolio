const DATABASE = "pagefolio-cache-v1";
const LIMIT = 50 * 1024 * 1024;
const GENERATION = "__generation";
const encoder = new TextEncoder();

function openCache() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("entries", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, operation) {
  const database = await openCache();
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction("entries", mode);
      const result = operation(tx.objectStore("entries"));
      tx.oncomplete = () => resolve(result.value);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    database.close();
  }
}

export async function cacheGet(key) {
  if (!key) return null;
  return transaction("readwrite", store => {
    const result = { value: null };
    const request = store.get(key);
    request.onsuccess = () => {
      const entry = request.result;
      if (entry) {
        result.value = entry.value;
        store.put({ ...entry, usedAt: Date.now() });
      }
    };
    return result;
  }).catch(() => null);
}

export async function cacheGeneration() {
  return transaction("readonly", store => {
    const result = { value: 0 };
    const request = store.get(GENERATION);
    request.onsuccess = () => { result.value = request.result?.value ?? 0; };
    return result;
  }).catch(() => null);
}

export async function cachePut(key, value, generation) {
  if (!key || generation === null) return;
  const size = encoder.encode(JSON.stringify(value)).length + encoder.encode(key).length + 128;
  if (size > LIMIT) return;
  return transaction("readwrite", store => {
    const result = {};
    const current = store.get(GENERATION);
    current.onsuccess = () => {
      if ((current.result?.value ?? 0) !== generation) return;
      const request = store.getAll();
      request.onsuccess = () => {
        const entries = request.result.filter(entry => entry.key !== key && entry.key !== GENERATION).sort((a, b) => a.usedAt - b.usedAt);
        let total = entries.reduce((sum, entry) => sum + entry.size, size);
        for (const entry of entries) {
          if (total <= LIMIT) break;
          store.delete(entry.key);
          total -= entry.size;
        }
        store.put({ key, size, usedAt: Date.now(), value });
      };
    };
    return result;
  }).catch(() => {});
}

export async function clearCache() {
  return transaction("readwrite", store => {
    const result = {};
    const current = store.get(GENERATION);
    current.onsuccess = () => {
      const value = (current.result?.value ?? 0) + 1;
      store.clear();
      store.put({ key: GENERATION, value, size: 0, usedAt: 0 });
      result.value = value;
    };
    return result;
  });
}

export async function digest(value) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function summaryKey(scope, page, { model, language, mode, instruction }) {
  if (!scope || !model) return null;
  return "summary:" + scope + ":" + await digest([page.url, page.title, page.body, model, language, mode, instruction]);
}
