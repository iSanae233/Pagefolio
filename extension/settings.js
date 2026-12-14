import { drawIcon, applyTheme } from "./icons.js";
import { availableUpdate, checkUpdates, installedVersion, matchesRelease } from "./updates.js";
import { connectorIssue, supportsConnector, HOST } from "./native.js";
import { clearCache } from "./cache.js";
import { localizeDocument, msg, normalizeLanguage, translate } from "./i18n.js";

const status = document.getElementById("settings-status");
const t = (key, vars) => translate(msg(key, vars), language);
const fields = [...document.querySelectorAll("[data-preference]")];
let language = "zh";
let preferences = {};
let generation = 0;
const defaults = {
  autoCheckUpdates: false, interfaceLanguage: "zh", theme: "system", summaryMode: "deep",
  summaryLanguage: "zh", summaryInstruction: "", persistCache: true, lastSummaryModel: "",
};

function update() {
  language = normalizeLanguage(preferences.interfaceLanguage);
  applyTheme(preferences.theme);
  localizeDocument(language);
  renderUpdates();
  renderConnection();
  for (const field of fields) {
    const value = preferences[field.dataset.preference];
    if (field.type === "checkbox") field.checked = value !== false;
    else if (field.id === "default-model") field.value = Array.from(field.options).some(option => option.value === value) ? value : "";
    else field.value = value ?? "";
  }
  document.getElementById("instruction-row").hidden = preferences.summaryMode !== "custom";
}

function feedback(key, error = false) {
  status.textContent = t(key);
  status.dataset.error = String(error);
}

async function request(action, args = {}) {
  const response = await chrome.runtime.sendNativeMessage(HOST, { action, ...args });
  if (!response?.ok) throw new Error("Connection failed");
  return response.data;
}

const guide = document.getElementById("setup-guide");
const platform = document.getElementById("setup-platform");
const command = document.getElementById("setup-command");
const commandFeedback = document.getElementById("command-feedback");
platform.value = /Win/i.test(navigator.platform) ? "win" : /Mac/i.test(navigator.platform) ? "mac" : "linux";

function showCommand() {
  const python = platform.value === "win" ? "py -3" : "/usr/bin/python3";
  command.textContent = python + " -I native/register.py " + chrome.runtime.id;
  document.getElementById("setup-installer").textContent = {
    win: "native/install.cmd", mac: "native/install.command", linux: "sh native/install.command",
  }[platform.value];
  commandFeedback.textContent = "";
}

function showGuide() {
  if (location.hash === "#setup") guide.open = true;
  if (location.hash === "#general") guide.open = false;
}

showCommand();
showGuide();
window.addEventListener("hashchange", showGuide);
platform.addEventListener("change", showCommand);
document.getElementById("copy-command").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(command.textContent);
    commandFeedback.textContent = t("copied");
  } catch { commandFeedback.textContent = t("copyManually"); }
});

const testConnection = document.getElementById("test-connection");
document.getElementById("extension-id").textContent = chrome.runtime.id;
let connectionInfo;
let connectionState = "connecting";

let lastCheck;
function renderConnection() {
  document.getElementById("checked-time").textContent = lastCheck
    ? t("lastConnection", { time: lastCheck.toLocaleTimeString(language, { timeStyle: "short" }) }) : "";
  const result = document.getElementById("connection-result");
  result.textContent = t(connectionState);
  result.dataset.error = String(!["connected", "connecting"].includes(connectionState));
  const info = connectionInfo;
  document.getElementById("upgrade-connector").hidden = !info ||
    (supportsConnector(info) && info.pdfText === true && info.snapshotDiff === true && info.obsidianExport === true);
  const details = [info?.version];
  if (info?.protocolVersion != null) details.push(t("protocolVersion", {version: info.protocolVersion}));
  else if (supportsConnector(info)) details.push(t("legacyConnector"));
  document.getElementById("connector-version").textContent = details.filter(Boolean).join(" · ") || "—";
}

testConnection.addEventListener("click", refreshConnection);
document.getElementById("verify-setup").addEventListener("click", () => {
  if (!testConnection.disabled) refreshConnection();
});

async function refreshConnection() {
  const current = ++generation;
  testConnection.disabled = true;
  connectionState = "connecting";
  connectionInfo = null;
  renderConnection();
  document.getElementById("storage-path").textContent = "";
  const models = document.getElementById("default-model");
  const storage = document.getElementById("choose-storage");
  const warning = document.getElementById("model-capability-warning");
  warning.hidden = true;
  models.removeAttribute("aria-describedby");
  models.replaceChildren(new Option(t("chooseModel"), ""));
  models.disabled = true;
  storage.disabled = true;
  try {
    const info = await request("getCapabilities");
    if (current !== generation) return;
    connectionInfo = info;
    const issue = connectorIssue(info);
    if (issue) {
      connectionState = issue;
      return;
    }
    document.getElementById("storage-path").textContent = info.libraryPath || "";
    storage.disabled = false;
    connectionState = "connected";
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
    connectionState = items.length ? "connected" : "modelListFailed";
  } catch {
    if (current === generation) connectionState = connectionInfo ? "modelListFailed" : "hostMissing";
  } finally {
    if (current === generation) {
      lastCheck = new Date();
      testConnection.disabled = false;
      renderConnection();
    }
  }
}

const checkButton = document.getElementById("check-updates");
const verifyButton = document.getElementById("verify-zip");
const archive = document.getElementById("archive-file");
let verification = "verifyHint";
let verificationId = 0;
let checking = false;
let release;

function renderUpdates() {
  const result = preferences.releaseCheck;
  const next = availableUpdate(result);
  if (release?.digest !== next?.digest || release?.version !== next?.version) {
    ++verificationId;
    verification = "verifyHint";
  }
  release = next;
  const summary = document.getElementById("update-status");
  let label = "currentVersion";
  if (checking) label = "checking";
  else if (result?.failed) label = "updateFailed";
  else if (release) label = "updateAvailable";
  else if (result) label = result.version ? "noUpdate" : "noRelease";
  summary.textContent = t(label, { version: installedVersion, latest: release?.version });
  summary.dataset.state = result?.failed ? "error" : release ? "available" : "";
  document.getElementById("last-check").textContent = result?.checkedAt
    ? t("lastCheck", { time: new Date(result.checkedAt).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }) })
    : t("notChecked");
  checkButton.disabled = checking;
  document.getElementById("release").hidden = !release;
  if (!release) return;
  const link = document.getElementById("release-link");
  link.href = release.url;
  link.textContent = t("releaseLink", release);
  document.getElementById("verify-archive").hidden = !release.digest;
  document.getElementById("digest-unavailable").hidden = Boolean(release.digest);
  verifyButton.disabled = checking || verification === "verifying";
  const notice = document.getElementById("verification");
  notice.textContent = t(verification, release);
  notice.dataset.error = String(["wrongZip", "verifyFailed"].includes(verification));
}

async function refreshUpdates(manual = false) {
  if (checking) return;
  checking = true;
  renderUpdates();
  try {
    preferences.releaseCheck = await checkUpdates(manual);
  } catch {
    preferences.releaseCheck = { ...preferences.releaseCheck, failed: true };
  } finally {
    checking = false;
    renderUpdates();
  }
}

document.querySelector(".version").textContent = "v" + installedVersion;
checkButton.addEventListener("click", () => refreshUpdates(true));
verifyButton.addEventListener("click", () => archive.click());
archive.addEventListener("change", async () => {
  const file = archive.files[0];
  archive.value = "";
  if (!file || !release?.digest) return;
  const id = ++verificationId;
  verification = "verifying";
  renderUpdates();
  let outcome;
  try {
    outcome = await matchesRelease(file, release.digest) ? "verifiedZip" : "wrongZip";
  } catch {
    outcome = "verifyFailed";
  }
  if (id !== verificationId) return;
  verification = outcome;
  renderUpdates();
});

async function resetCache() {
  await clearCache();
  await chrome.storage.local.set({ cacheReset: Date.now() });
}

try {
  const stored = await chrome.storage.local.get(null);
  preferences = { ...defaults, ...stored, summaryLanguage: stored.summaryLanguage ?? stored.interfaceLanguage ?? "zh" };
  update();
  refreshConnection();
  if (preferences.autoCheckUpdates === true) refreshUpdates();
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
      if (key === "autoCheckUpdates" && value) refreshUpdates();
      update();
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
  if (changes.releaseCheck) {
    preferences.releaseCheck = changes.releaseCheck.newValue;
    renderUpdates();
  }
  if (!Object.keys(defaults).some(key => changes[key])) return;
  for (const key of Object.keys(defaults)) {
    if (changes[key]) preferences[key] = changes[key].newValue ?? defaults[key];
  }
  update();
});

const navigation = [...document.querySelectorAll("nav a")];
const symbols = { setup: "spark", general: "settings", ai: "adjust", connections: "plug", updates: "refresh", data: "folder", about: "about" };
for (const link of navigation) drawIcon(link, symbols[link.hash.slice(1)]);
function markSection() {
  const target = navigation.find(link => link.hash === location.hash);
  const bottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  const atEnd = bottom && target && document.querySelector(target.hash).getBoundingClientRect().top >= 0;
  const active = atEnd ? target : navigation.filter(link => document.querySelector(link.hash).getBoundingClientRect().top < 100).at(-1)
    ?? navigation.find(link => link.hash === "#general");
  for (const link of navigation) {
    if (link === active) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("scroll", markSection, { passive: true });
window.addEventListener("hashchange", markSection);
markSection();
