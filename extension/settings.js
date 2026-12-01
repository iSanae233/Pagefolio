import { clearCache } from "./cache.js";
import { localizeDocument, msg, normalizeLanguage, translate } from "./i18n.js";

const status = document.getElementById("settings-status");
const t = key => translate(msg(key), language);
const fields = [...document.querySelectorAll("[data-preference]")];
let language = "zh";
let preferences = {};
let generation = 0;
const defaults = {
  interfaceLanguage: "zh", provider: "codex", theme: "system", summaryMode: "deep",
  summaryLanguage: "zh", summaryInstruction: "", persistCache: true, lastSummaryModel: "",
};

function update() {
  language = normalizeLanguage(preferences.interfaceLanguage);
  document.documentElement.dataset.theme = preferences.theme;
  localizeDocument(language);
  for (const field of fields) {
    const value = preferences[field.dataset.preference];
    if (field.type === "checkbox") field.checked = value !== false;
    else if (field.id === "default-model") field.value = Array.from(field.options).some(option => option.value === value) ? value : "";
    else field.value = value ?? "";
  }
  document.getElementById("instruction-row").hidden = preferences.summaryMode !== "custom";
  document.getElementById("claude-hint").hidden = preferences.provider !== "claude";
}

function feedback(key, error = false) {
  status.textContent = t(key);
  status.dataset.error = String(error);
}

async function request(action, args = {}) {
  const response = await chrome.runtime.sendNativeMessage("local.pagefolio.codex", { action, provider: preferences.provider, ...args });
  if (!response?.ok) throw new Error("Connection failed");
  return response.data;
}

async function refreshConnection() {
  const current = ++generation;
  const version = document.getElementById("connector-version");
  const models = document.getElementById("default-model");
  const storage = document.getElementById("choose-storage");
  const warning = document.getElementById("model-capability-warning");
  warning.hidden = true;
  models.removeAttribute("aria-describedby");
  models.disabled = true;
  storage.disabled = true;
  try {
    const info = await request("getCapabilities");
    if (current !== generation) return;
    version.textContent = info.version || t("connectorUpgrade");
    document.getElementById("storage-path").textContent = info.libraryPath || "";
    if (info.version !== "1.0.0") return feedback("connectorUpgrade", true);
    storage.disabled = false;
    models.replaceChildren(new Option(t("chooseModel"), ""));
    if (preferences.provider !== "codex") return;
    if (info.summaryAvailable !== true) {
      warning.hidden = false;
      models.setAttribute("aria-describedby", warning.id);
      return;
    }
    const items = [];
    let cursor;
    const seen = new Set();
    do {
      const result = await request("listSummaryModels", { cursor, scope: info.scope });
      items.push(...result.models);
      cursor = result.nextCursor;
      if (cursor && (seen.has(cursor) || seen.size > 100)) throw new Error("Pagination failed");
      seen.add(cursor);
    } while (cursor);
    if (current !== generation) return;
    models.append(...items.map(model => new Option(model.name, model.id)));
    models.value = items.some(item => item.id === preferences.lastSummaryModel) ? preferences.lastSummaryModel : "";
    models.disabled = !items.length;
  } catch {
    if (current === generation) version.textContent = t("connectionUnavailable");
  }
}

async function resetCache() {
  await clearCache();
  await chrome.storage.local.set({ cacheReset: Date.now() });
}

try {
  const stored = await chrome.storage.local.get(null);
  preferences = { ...defaults, ...stored, summaryLanguage: stored.summaryLanguage ?? stored.interfaceLanguage ?? "zh" };
  update();
  refreshConnection();
} catch {
  preferences = { ...defaults };
  update();
  feedback("settingsLoadError", true);
}

for (const field of fields) {
  field.addEventListener("change", async () => {
    const key = field.dataset.preference;
    const value = field.type === "checkbox" ? field.checked : field.value;
    try {
      await chrome.storage.local.set({ [key]: value });
      if (key === "persistCache" && !value) await resetCache();
      preferences[key] = value;
      update();
      if (key === "provider") refreshConnection();
      feedback("settingsSaved");
    } catch {
      update();
      feedback("settingsError", true);
    }
  });
}
document.getElementById("clear-cache").addEventListener("click", async () => {
  try { await resetCache(); feedback("cacheCleared"); }
  catch { feedback("settingsError", true); }
});
document.getElementById("choose-storage").addEventListener("click", async () => {
  const button = document.getElementById("choose-storage");
  button.disabled = true;
  try {
    const info = await request("chooseStorage");
    document.getElementById("storage-path").textContent = info.libraryPath;
    await resetCache();
    await chrome.storage.local.set({ storageRevision: Date.now() });
    feedback("settingsSaved");
  } catch { feedback("settingsError", true); }
  finally { button.disabled = false; }
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const key of Object.keys(defaults)) {
    if (changes[key]) preferences[key] = changes[key].newValue ?? defaults[key];
  }
  update();
});
