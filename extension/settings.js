import { localizeDocument, msg, normalizeLanguage, translate } from "./i18n.js";

const field = document.getElementById("interface-language");
const status = document.getElementById("settings-status");
let language = "zh";
let statusKey = "";

function render() {
  localizeDocument(language);
  field.value = language;
  status.textContent = statusKey ? translate(msg(statusKey), language) : "";
  status.dataset.error = String(statusKey.endsWith("Error"));
}

try {
  const preferences = await chrome.storage.local.get("interfaceLanguage");
  language = normalizeLanguage(preferences.interfaceLanguage);
  field.disabled = false;
} catch {
  statusKey = "settingsLoadError";
}
render();

field.addEventListener("change", async () => {
  const next = normalizeLanguage(field.value);
  field.disabled = true;
  try {
    await chrome.storage.local.set({ interfaceLanguage: next });
    language = next;
    statusKey = "settingsSaved";
  } catch {
    statusKey = "settingsError";
  } finally {
    field.disabled = false;
    render();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.interfaceLanguage) {
    language = normalizeLanguage(changes.interfaceLanguage.newValue);
    render();
  }
});
