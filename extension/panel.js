import { applyTheme, drawIcon } from "./icons.js";
import { availableUpdate, checkUpdates } from "./updates.js";
import { captureLoadedCaptions, documentText, pdfText } from "./documents.js";
import { cacheGet, cachePut, cacheGeneration, summaryKey } from "./cache.js";
import { connectorIssue, connectReader, transferFile } from "./native.js";
import { locatePassage, pageIdentity, passageURL, readPageSelection, savedPassage } from "./anchors.js";
import { capturePage } from "./capture.js";
import { connectorError, localizeDocument, msg, normalizeLanguage, translate } from "./i18n.js";
import { installSelectionClipper } from "./selection.js";
import { buildOverview, overviewMarkdown, summaryInput, toArchivedDocument, toDocument, verifiedTargets } from "./overview.js";

for (const node of document.querySelectorAll("[data-icon]")) drawIcon(node, node.dataset.icon);
const panelWindowId = (await chrome.windows.getCurrent()).id;
const hostName = "local.pagefolio.codex";
const element = id => document.getElementById(id);
const project = element("project");
const chat = element("chat");
const search = element("search");
const searchToggle = element("toggle-search");
const retry = element("reload-chats");
const save = element("save");
const summarize = element("summarize");
const modelSelect = element("summary-model");
const summaryView = element("view-summary");
const modelToggle = element("toggle-models");
const summaryTools = element("summary-tools");
const openChat = element("open-chat");
const refreshSources = element("refresh-sources");
const sourceSearch = element("source-search");
const sourceTypeFilter = element("source-type");
const exportButton = element("export-chat");
const revealButton = element("reveal-export");
const saveSummary = element("save-summary");
const regenerate = element("regenerate-summary");
const excerptForm = element("excerpt-form");
const saveExcerpt = element("save-excerpt");
let draftExcerpt;
let language = "zh";
let connectorScope = null;
let connectorCapabilities;
let cacheEnabled = true;
let cacheEpoch = 0;
let connectionGeneration = 0;
let connectionVerification;
let connected = false;
const context = () => ({ scope: connectorScope });
const canSummarize = () => connected && connectorCapabilities?.summaryAvailable === true;
const summaryConfig = model => ({
  model, language: element("summary-language").value,
  mode: element("summary-mode").value,
  instruction: element("summary-mode").value === "custom" ? element("summary-instruction").value.trim() : "",
});
const statuses = new Map();
const t = (key, vars) => translate(msg(key, vars), language);

function sameSummaryConfig(summary, config) {
  return Boolean(summary && ["model", "language", "mode", "instruction"].every(key => summary[key] === config[key]));
}

function status(id, message, state = "") {
  const node = element(id);
  statuses.set(id, message);
  node.textContent = translate(message, language);
  node.dataset.state = state;
  if (id === "connection") node.title = node.textContent;
  if (id === "source-status") {
    const busy = ["loadingSources", "refreshingSources"].includes(message?.key);
    if (busy && !displayedSources.length) {
      element("linked-count").textContent = element("local-count").textContent = "…";
    }
    element("source-list").setAttribute("aria-busy", String(busy));
    refreshSources.classList.toggle("working", busy);
  }
}

function localizedOption(key, value = "") {
  const option = new Option(t(key), value);
  option.dataset.text = key;
  return option;
}

function placeholder(key) {
  const option = localizedOption(key);
  option.disabled = true;
  option.hidden = true;
  return option;
}

function uiError(message) {
  const error = new Error(translate(message, language));
  error.localized = message;
  return error;
}

const errorText = error => error.localized ?? msg("connectorRequest");

let currentPage;
let activeTabId;
let captureVersion = 0;
let sourceVersion = 0;
let displayedSourceThread = "";
let displayedSources = [];
let exportResult;
let exporting = false;
const sourceCache = new Map();
const sourceLoads = new Map();
let saving = false;
let editingDestination = false;
let openingChat = false;
let pendingSummary;
let models = new Map();
let modelLoadVersion = 0;
let projects = new Map();

async function host(action, args = {}) {
  let response;
  try {
    response = await chrome.runtime.sendNativeMessage(hostName, { action, ...context(), ...args });
  } catch (error) {
    if (/specified native messaging host not found|host not found|not registered/i.test(error.message)) {
      throw uiError(msg("connectorMissing"));
    }
    if (/access.*forbidden/i.test(error.message)) {
      throw uiError(msg("connectorUnauthorized"));
    }
    throw uiError(msg("connectorFailed"));
  }
  if (!response?.ok) throw uiError(connectorError(response?.error));
  return response.data;
}

function create(tag, content = "") {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function selectedChatName() {
  return chat.value ? chat.selectedOptions[0]?.textContent ?? "" : "";
}

function updateDestination() {
  const name = selectedChatName();
  const path = element("destination-path");
  const destination = element("destination-summary");
  const change = element("change-destination");
  destination.hidden = !name || chat.disabled;
  element("destination-fields").hidden = !destination.hidden && !editingDestination;
  path.textContent = name ? project.selectedOptions[0]?.textContent + " › " + name : "";
  path.title = path.textContent;
  change.title = t(editingDestination ? "done" : "change") + " · " + path.textContent;
  change.setAttribute("aria-expanded", String(editingDestination));
  element("excerpt-destination").textContent = name
    ? t("excerptDestination", { chat: name }) : t("selectDestination");
}

function updateSave() {
  const name = selectedChatName();
  save.disabled = !connected || !currentPage || !name || chat.disabled || saving;
  saveSummary.disabled = save.disabled;
  saveExcerpt.disabled = !connected || !draftExcerpt || !name || chat.disabled || saving;
  save.title = name ? t("savePageHint", { chat: name }) : t("selectDestination");
  saveSummary.title = name ? t("saveSummaryHint", { chat: name }) : t("selectDestination");
  updateDestination();
  const match = currentPage && displayedSourceThread === chat.value
    && displayedSources.some(source => source.snapshotId && source.url === currentPage.url && source.kind !== "excerpt");
  element("saved-indicator").hidden = !match;
  for (const id of ["backup-chat", "backup-project", "backup-file", "document-file", "import-transcript"]) {
    element(id).disabled = !connected || !chat.value;
  }
}

function renderOverview({ lead, sections }, pageURL) {
  element("lead").hidden = !lead.length;
  element("lead").replaceChildren(...lead.map(point => create("p", point)));
  const outline = element("sections");
  outline.replaceChildren();
  element("outline-controls").open = false;
  element("outline-controls").hidden = !sections.length;
  element("section-jump").replaceChildren(placeholder("jumpSection"),
    ...sections.map((section, index) => new Option(section.title, String(index))));
  element("section-jump").value = "";
  const stack = [];
  for (const [sectionIndex, section] of sections.entries()) {
    while (stack.length && stack.at(-1).level >= section.level) stack.pop();
    const parent = stack.at(-1);
    const row = create("li");
    const details = create("details");
    details.open = true;
    details.dataset.section = String(sectionIndex);
    const summary = create("summary", section.title);
    details.append(summary);
    if (section.id) {
      row.classList.add("has-heading-target");
      const control = passageControl(pageURL, { id: section.id });
      control.classList.add("heading-target");
      row.append(control);
    }
    const list = create("ul");
    list.className = "points";
    section.points.forEach((point, index) => {
      const target = section.targets?.[index];
      if (lead.includes(point) && !target) return;
      const pointRow = create("li");
      const content = create("div");
      content.className = "point-content";
      content.append(create("span", point));
      if (target) content.append(passageControl(pageURL, target));
      pointRow.append(content);
      list.append(pointRow);
    });
    if (list.childElementCount) details.append(list);
    if (parent && !parent.branch) {
      parent.branch = create("ul");
      parent.branch.className = "branch";
      parent.details.append(parent.branch);
    }
    row.append(details);
    (parent?.branch ?? outline).append(row);
    stack.push({ level: section.level, details });
  }
}

function clearCapturedPage() {
  ++captureVersion;
  currentPage = undefined;
  updateSave();
  updateSummaryControls();
  element("domain").hidden = true;
  status("title", msg("currentPage"));
  element("title").removeAttribute("title");
  status("save-status", "");
  status("capture-status", msg("readingPage"));
  summaryView.hidden = true;
  element("quick-ai").hidden = true;
  modelToggle.hidden = true;
  summaryTools.hidden = true;
  modelToggle.setAttribute("aria-expanded", "false");
  status("summary-status", "");
  status("summary-action-status", "");
  element("summary-actions").hidden = true;
  element("lead").hidden = true;
  element("lead").replaceChildren();
  element("sections").replaceChildren();
  element("outline-controls").hidden = true;
  return captureVersion;
}

async function capture(expectedTabId, { duringLoad = false } = {}) {
  const requestedVersion = captureVersion;
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, windowId: panelWindowId });
  } catch {
    // The active tab can disappear as its window closes.
  }
  if (requestedVersion !== captureVersion || (typeof expectedTabId === "number" && tab?.id !== expectedTabId)) return;
  activeTabId = tab?.id;
  const version = clearCapturedPage();

  try {
    if (!tab?.id || (tab.url && !/^https?:\/\//i.test(tab.url))) {
      throw uiError(msg("openWebPage"));
    }
    if (tab.status === "loading" && !duringLoad) return;
    let result;
    try {
      [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capturePage });
    } catch {
      throw uiError(msg("authorizePage"));
    }
    const page = result?.result;
    if (version !== captureVersion) return;
    if (!page?.blocks.length) throw uiError(msg("noPageText"));
    if (!/^https?:\/\//i.test(page.url)) throw uiError(msg("openWebPage"));
    if (tab.url && pageIdentity(tab.url) !== pageIdentity(page.url)) throw uiError(msg("pageUpdating"));
    page.body = toDocument(page);
    page.archived = toArchivedDocument(page);
    page.tabId = tab.id;
    page.documentId = result.documentId;

    currentPage = page;
    status("domain", new URL(page.url).hostname);
    element("domain").hidden = false;
    status("title", page.title || msg("untitledPage"));
    element("title").title = element("title").textContent;
    showOverview(page);
    modelToggle.hidden = false;
    restoreSummary(page).catch(() => {});
    const target = result.documentId ? { tabId: tab.id, documentIds: [result.documentId] } : { tabId: tab.id };
    chrome.scripting.executeScript({ target, func: installSelectionClipper }).catch(() => {});
  } catch (error) {
    if (version === captureVersion) status("capture-status", errorText(error), "error");
  } finally {
    updateSave();
  }
}

function updateSummaryControls() {
  element("summary-account-warning").hidden = !connected || canSummarize();
  modelSelect.disabled = !canSummarize() || !models.size || Boolean(pendingSummary);
  summarize.disabled = !canSummarize() || !currentPage || !modelSelect.value || Boolean(pendingSummary);
  element("quick-ai").hidden = !currentPage || Boolean(currentPage.summary);
  element("quick-ai").disabled = Boolean(pendingSummary);
  regenerate.disabled = !canSummarize() || Boolean(pendingSummary) || !models.has(currentPage?.summary?.model);
  element("document-summary-warning").hidden = element("summary-account-warning").hidden;
  for (const control of document.querySelectorAll(".document-summary-controls")) {
    updateDocumentSummaryControls(control);
  }
}

function updateDocumentSummaryControls(control) {
  const model = control.querySelector("select"), button = control.querySelector("button");
  const available = canSummarize() && models.size > 0;
  const busy = control.dataset.busy === "true";
  control.hidden = !available;
  if (available && !busy) {
    const selected = model.value;
    const choices = [...models.values()];
    if (choices.length !== model.options.length || choices.some((item, index) =>
      item.id !== model.options[index].value || item.name !== model.options[index].textContent)) {
      model.replaceChildren(...choices.map(item => new Option(item.name, item.id)));
    }
    model.value = models.has(selected) ? selected : models.has(modelSelect.value) ? modelSelect.value : choices[0].id;
  }
  model.disabled = button.disabled = busy || !available;
}

function selectedOverview(page) {
  return page.showLocal ? null : page.summary;
}

function showOverview(page, rerender = true) {
  const ai = selectedOverview(page);
  if (!ai && statuses.get("summary-status")?.key === "cacheHit") status("summary-status", "");
  const clipped = ai ? ai.inputTruncated || page.truncated : page.truncated;
  const label = ai ? t("modelCaption", { model: models.get(ai.model)?.name ?? ai.model }) : t("localSummary");
  status("capture-status", clipped ? msg("shortened", { label })
    : page.archived?.linksTruncated ? msg("linksShortened", { label }) : label);
  summaryView.hidden = !page.summary;
  regenerate.hidden = !ai;
  element("summary-actions").hidden = false;
  summaryView.textContent = t(ai ? "viewLocal" : "viewAi");
  updateSummaryControls();
  if (rerender) renderOverview(ai ? verifiedTargets(page, ai.overview) : buildOverview(page), page.url);
}

async function loadModels() {
  const generation = connectionGeneration, version = ++modelLoadVersion;
  const active = () => generation === connectionGeneration && version === modelLoadVersion && canSummarize();
  const retry = element("retry-models");
  retry.hidden = true;
  status("summary-status", "");
  if (!canSummarize()) {
    models.clear();
    modelSelect.replaceChildren(placeholder("chooseModel"));
    updateSummaryControls();
    return;
  }
  try {
    const available = await readPages("listSummaryModels", {}, "models");
    const { lastSummaryModel } = await chrome.storage.local.get("lastSummaryModel");
    if (!active()) return;
    models = new Map(available.map(model => [model.id, model]));
    if (!available.length) throw uiError(msg("modelsUnavailable"));
    modelSelect.replaceChildren(placeholder("chooseModel"),
      ...available.map(model => new Option(model.name, model.id)));
    modelSelect.value = models.has(lastSummaryModel) ? lastSummaryModel : "";
  } catch {
    if (!active()) return;
    models.clear();
    modelSelect.replaceChildren(placeholder("modelsUnavailable"));
    modelSelect.value = "";
    retry.hidden = false;
  }
  updateSummaryControls();
}

async function restoreSummary(page = currentPage, verified = false) {
  const scope = connectorScope;
  const epoch = cacheEpoch;
  if (!page) return;
  const config = summaryConfig(modelSelect.value);
  if (page.summary && !sameSummaryConfig(page.summary, config)) {
    delete page.summary;
    page.showLocal = true;
    if (currentPage === page) showOverview(page);
  }
  if (!canSummarize() || !scope || !cacheEnabled) return;
  if (!verified && !await verifyConnection()) return;
  const key = await summaryKey(scope, page, config);
  const summary = await cacheGet(key);
  if (summary && canSummarize() && currentPage === page && connectorScope === scope && cacheEpoch === epoch &&
      JSON.stringify(config) === JSON.stringify(summaryConfig(modelSelect.value))) {
    page.summary = summary;
    page.showLocal = false;
    showOverview(page);
    status("summary-status", msg("cacheHit"));
  }
}

function verifyConnection() {
  const generation = connectionGeneration;
  if (connectionVerification?.generation === generation) return connectionVerification.promise;
  const promise = verifyConnectionOnce(generation).finally(() => {
    if (connectionVerification?.promise === promise) connectionVerification = undefined;
  });
  connectionVerification = { generation, promise };
  return promise;
}

async function verifyConnectionOnce(generation) {
  try {
    const next = await host("getCapabilities", { scope: null });
    if (generation !== connectionGeneration) return false;
    if (!connected || connectorIssue(next) || next.scope !== connectorScope) {
      await loadChats();
      return false;
    }
    const eligibilityChanged = next.summaryAvailable !== connectorCapabilities?.summaryAvailable;
    const toolsChanged = next.snapshotDiff !== connectorCapabilities?.snapshotDiff
      || next.obsidianExport !== connectorCapabilities?.obsidianExport;
    connectorCapabilities = next;
    if (toolsChanged && displayedSources.length) applySourceFilter();
    if (eligibilityChanged) {
      loadModels().then(() => restoreSummary(currentPage, true)).catch(() => {});
    }
    return true;
  } catch {
    if (generation === connectionGeneration) {
      connected = false;
      connectorScope = null;
      ++sourceVersion;
      ++documentGeneration;
      displayedSourceThread = "";
      element("document-list").replaceChildren();
      project.disabled = true;
      sourceCache.clear();
      renderSources([]);
      if (currentPage) {
        delete currentPage.summary;
        showOverview(currentPage);
      }
      chat.disabled = true;
      updateSave();
      updateSummaryControls();
      status("connection", msg("connectionUnavailable"), "error");
      retry.hidden = false;
    }
    return false;
  }
}

async function generateSummary(force = false) {
  const page = currentPage;
  if (!page || pendingSummary || !canSummarize() || !await verifyConnection() || !canSummarize() || page !== currentPage) return;
  const scope = connectorScope;
  const epoch = cacheEpoch;
  const model = modelSelect.value;
  if (!models.has(model)) return;
  const config = summaryConfig(model);
  const key = await summaryKey(scope, page, config);
  const generation = cacheEnabled ? await cacheGeneration() : null;
  const isCurrent = () => currentPage === page && connectorScope === scope && canSummarize() && sameSummaryConfig(config, summaryConfig(modelSelect.value));
  if (!force) {
    const cached = cacheEnabled ? await cacheGet(key) : null;
    if (!isCurrent()) return;
    if (cached) {
      page.summary = cached;
      page.showLocal = false;
      showOverview(page);
      status("summary-status", msg("cacheHit"));
      return;
    }
  }
  if (pendingSummary || !isCurrent()) return;
  pendingSummary = page;
  status("summary-action-status", "");
  updateSummaryControls();
  const progress = msg("generating", { model: models.get(model).name });
  status("summary-status", progress);
  try {
    const input = summaryInput(page.body, config.language);
    const response = await host("summarize", { ...config, title: page.title, body: input.body });
    const summary = { ...response, ...config, inputTruncated: input.truncated || response.inputTruncated };
    if (connectorScope === scope) {
      if (cacheEnabled && cacheEpoch === epoch) await cachePut(key, summary, generation);
      if (isCurrent()) {
        page.summary = summary;
        page.showLocal = false;
      }
    }
    if (statuses.get("summary-status") === progress) status("summary-status", "");
  } catch (error) {
    if (statuses.get("summary-status") === progress) status("summary-status", isCurrent() ? errorText(error) : "", isCurrent() ? "error" : "");
  } finally {
    pendingSummary = undefined;
    updateSummaryControls();
    if (isCurrent() && currentPage.summary) showOverview(currentPage);
  }
}

async function readPages(action, args, property) {
  const items = [];
  const cursors = new Set();
  const scope = connectorScope;
  const connection = connectorCapabilities?.readSession ? connectReader(scope) : null;
  let cursor;
  try {
    if (connection) await connection.ready;
    do {
      const payload = { action, ...args, paged: true, cursor, scope };
      const page = await (connection ? connection.request(payload) : host(action, payload));
      items.push(...(Array.isArray(page) ? page : page[property]));
      cursor = page.nextCursor;
      if (cursor && (cursors.has(cursor) || cursors.size >= 5000)) throw uiError(msg("paginationFailure"));
      cursors.add(cursor);
    } while (cursor);
    return items;
  } finally {
    connection?.close();
  }
}

// Use the full directory as the project key so unrelated same-name folders stay separate.
const projectKey = thread => thread.cwd || "no-directory";
const folderName = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;

function updateChats(selected = chat.value) {
  const group = projects.get(project.value) ?? [];
  const query = search.value.trim().toLocaleLowerCase();
  const matching = group.filter(thread => (thread.name || t("untitledChat")).toLocaleLowerCase().includes(query));
  const selectedThread = group.find(thread => thread.id === selected);
  const visible = selectedThread && !matching.includes(selectedThread)
    ? [selectedThread, ...matching]
    : matching;
  chat.replaceChildren(placeholder(project.value ? "chooseChat" : "projectFirst"),
    ...visible.map(thread => thread.name ? new Option(thread.name, thread.id) : localizedOption("untitledChat", thread.id)));
  chat.value = visible.some(thread => thread.id === selected) ? selected : "";
  chat.disabled = !visible.length;
  searchToggle.disabled = !group.length;
  status("chat-status", query && !matching.length ? msg("noMatchingChats") : "");
  updateSave();
}

function toggleSearch(open, selected) {
  element("chat-search").hidden = !open;
  searchToggle.setAttribute("aria-expanded", String(open));
  if (open) {
    search.focus();
  } else {
    search.value = "";
    updateChats(selected);
  }
}

async function loadChats() {
  const generation = ++connectionGeneration;
  connected = false;
  updateSummaryControls();
  retry.hidden = true;
  status("connection", msg("connecting"), "pending");
  status("chat-status", "");
  status("save-status", "");
  project.disabled = true;
  chat.disabled = true;
  searchToggle.disabled = true;
  updateSave();
  try {
    const capabilities = await host("getCapabilities", { scope: null });
    if (generation !== connectionGeneration) return;
    const issue = connectorIssue(capabilities);
    if (issue) throw uiError(msg(issue));
    if (connectorScope !== capabilities.scope) {
      ++sourceVersion;
      displayedSourceThread = "";
      sourceCache.clear();
      sourceLoads.clear();
      renderSources([]);
      element("document-list").replaceChildren();
      if (currentPage) { delete currentPage.summary; showOverview(currentPage); }
    }
    connectorScope = capabilities.scope;
    connectorCapabilities = capabilities;
    const { lastProject, lastChat } = await chrome.storage.local.get(["lastProject", "lastChat"]);
    const threads = await readPages("listChats", {}, "threads");
    if (generation !== connectionGeneration) return;
    const threadsById = new Map(threads.map(thread => [
      thread.id, thread,
    ]));

    projects = new Map();
    for (const thread of threadsById.values()) {
      const key = projectKey(thread);
      if (!projects.has(key)) projects.set(key, []);
      projects.get(key).push(thread);
    }
    const names = new Map();
    for (const key of projects.keys()) {
      const name = folderName(key);
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    project.replaceChildren(placeholder("chooseProject"), ...[...projects.keys()].map(key => {
      const name = folderName(key);
      if (key === "no-directory") return localizedOption("noDirectory", key);
      const option = new Option(names.get(name) > 1 ? key : name, key);
      option.title = key;
      return option;
    }));
    const previousChat = threadsById.get(lastChat);
    const previousProject = lastProject || (previousChat && projectKey(previousChat));
    project.value = projects.has(previousProject) ? previousProject : "";
    connected = true;
    updateChats(lastChat);
    project.disabled = !projects.size;
    status("connection", msg("connected"), "success");
    if (!projects.size) status("chat-status", msg("noChats"));
    await loadModels();
    if (generation !== connectionGeneration) return;
    if (currentPage) modelToggle.hidden = false;
    restoreSummary(currentPage, true).catch(() => {});
    if (chat.value && element("sources").hidden) loadSources(false, true);
  } catch (error) {
    if (generation !== connectionGeneration) return;
    connected = false;
    connectorScope = null;
    ++sourceVersion;
    ++documentGeneration;
    sourceCache.clear();
    displayedSourceThread = "";
    renderSources([]);
    element("document-list").replaceChildren();
    if (currentPage) { delete currentPage.summary; showOverview(currentPage); }
    retry.hidden = false;
    status("connection", msg("connectionUnavailable"), "error");
    status("chat-status", errorText(error), "error");
  }
  if (generation !== connectionGeneration) return;
  if (!element("sources").hidden && connected) loadSources(false, true);
  if (!element("documents").hidden && connected) loadDocuments();
}

function localizedText(node, key) {
  node.dataset.text = key;
  node.textContent = t(key);
  return node;
}

function browserLink(url) {
  const link = create("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function passageControl(url, target) {
  const button = create("button");
  button.className = "passage-control";
  button.type = "button";
  button.dataset.label = "sourcePassage";
  button.dataset.title = "sourcePassage";
  button.setAttribute("aria-label", t("sourcePassage"));
  button.title = t("sourcePassage");
  drawIcon(button, "target");
  button.addEventListener("click", () => jumpToPassage(url, target));
  return button;
}

async function jumpToPassage(url, target, fromExcerpt = false) {
  const feedback = fromExcerpt ? "open-chat-status" : "summary-action-status";
  const tabId = fromExcerpt ? undefined : currentPage?.tabId;
  const expected = pageIdentity(url);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || (!fromExcerpt && tab.id !== tabId)) {
      status(feedback, msg("passagePageChanged"), "error");
      return;
    }
    if (tab.url && pageIdentity(tab.url) !== expected) {
      if (fromExcerpt) {
        await chrome.tabs.update(tab.id, { url });
        status(feedback, msg("passageNavigating"), "success");
      } else {
        status(feedback, msg("passagePageChanged"), "error");
      }
      return;
    }
    let response;
    try {
      [response] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: locatePassage, args: [expected, target] });
    } catch {
      if (fromExcerpt) {
        // If the extension lacks access, Chrome can still follow the saved fragment in this tab.
        await chrome.tabs.update(tab.id, { url });
        status(feedback, msg("passageNavigating"), "success");
        return;
      }
      status(feedback, msg("passageNeedsAccess"), "error");
      return;
    }
    const result = response?.result;
    if (result === "differentPage" && fromExcerpt) {
      await chrome.tabs.update(tab.id, { url });
      status(feedback, msg("passageNavigating"), "success");
      return;
    }
    const resultKeys = { located: "locatedPassage", section: "locatedSection",
      differentPage: "passagePageChanged", notFound: "passageUnavailable" };
    status(feedback, msg(resultKeys[result] ?? "passageUnavailable"), result === "located" || result === "section" ? "success" : "error");
  } catch {
    status(feedback, msg("passageUnavailable"), "error");
  }
}

function comparison(source, previous, threadId, scope) {
  const details = create("details");
  details.className = "snapshot-diff";
  const toggle = localizedText(create("summary"), "comparePrevious");
  toggle.className = "text-button preview-toggle";
  const body = create("div");
  body.className = "source-preview";
  const active = () => details.isConnected && activeSelection(threadId, scope);
  let loaded = false;
  details.append(toggle, body);
  details.addEventListener("toggle", async () => {
    if (!details.open || loaded || !active()) return;
    loaded = true;
    body.replaceChildren(localizedText(create("p"), "previewLoading"));
    try {
      if (!await verifyConnection() || !active()) throw new Error();
      const diff = await host("compareSnapshots", {threadId, scope, snapshotId: source.snapshotId, previousId: previous.snapshotId});
      if (!active()) return;
      const date = item => new Date(item.savedAt).toLocaleString(language);
      body.replaceChildren(create("strong", t("diffDates", {from:date(previous), to:date(source)})));
      const lines = create("pre");
      lines.className = "source-preview-text";
      for (const line of diff.lines) {
        const row = create("span", line + "\n");
        if (line.startsWith("+")) row.className = "diff-add";
        if (line.startsWith("-")) row.className = "diff-remove";
        lines.append(row);
      }
      body.append(lines);
      if (diff.truncated || !diff.lines.length) body.append(localizedText(create("p"), diff.truncated ? "diffCut" : "sameBody"));
    } catch {
      loaded = false;
      body.replaceChildren(localizedText(create("p"), "previewFailed"));
    }
  });
  return details;
}

function sourcePreview(source, threadId) {
  const scope = connectorScope;
  const active = () => activeSelection(threadId, scope);
  const details = create("details");
  const caption = localizedText(create("summary"), source.kind === "excerpt" ? "previewExcerpt" : "previewSummary");
  caption.className = "text-button preview-toggle";
  const content = create("div");
  content.className = "source-preview";
  const feedback = create("p");
  feedback.setAttribute("role", "status");
  details.append(caption, content);
  let loading = false;
  let loaded = false;
  details.addEventListener("toggle", async () => {
    if (!details.open || loading || loaded) return;
    loading = true;
    content.replaceChildren(localizedText(feedback, "previewLoading"));
    const args = { threadId, snapshotId: source.snapshotId };
    try {
      if (!active() || !await verifyConnection() || !active()) return;
      const snapshot = await host("readSnapshot", { ...args, scope });
      if (!active()) return;
      const body = create("pre", snapshot.text);
      body.className = "source-preview-text";
      const actions = create("div");
      actions.className = "preview-actions";
      const copy = localizedText(create("button"), "copySummary");
      if (snapshot.kind === "excerpt") localizedText(copy, "copyExcerpt");
      const reference = localizedText(create("button"), "copyReference");
      const open = localizedText(create("button"), "openSnapshot");
      const run = (button, callback, success) => {
        button.className = "text-button";
        button.addEventListener("click", async () => {
          try {
            if (!active() || !await verifyConnection() || !active()) return;
            await callback();
            localizedText(feedback, success);
          } catch {
            localizedText(feedback, "previewFailed");
          }
        });
      };
      run(copy, () => navigator.clipboard.writeText([snapshot.text, snapshot.note].filter(Boolean).join("\n\n")), "copied");
      run(reference, () => navigator.clipboard.writeText(t("snapshotReference", { path: snapshot.path })), "referenceCopied");
      run(open, () => host("openSnapshot", args), "snapshotOpened");
      actions.append(copy, reference, open);
      content.replaceChildren(body);
      if (snapshot.note) {
        const note = create("div");
        note.className = "source-preview-note";
        note.append(localizedText(create("strong"), "excerptNoteLabel"), create("p", snapshot.note));
        content.append(note);
      }
      delete feedback.dataset.text;
      feedback.textContent = "";
      content.append(actions, feedback);
      loaded = true;
    } catch {
      localizedText(feedback, "previewFailed");
    } finally {
      loading = false;
    }
  });
  return details;
}

function sourceType(source) {
  if (source.kind === "excerpt") return "excerpt";
  return source.savedAs === "summary" || (!source.savedAs && source.summaryModel) ? "summary" : "page";
}

async function retrySourceLink(button, source, threadId) {
  const scope = connectorScope;
  if (!activeSelection(threadId, scope) || !await verifyConnection()) return;
  button.disabled = true;
  status("source-action-status", "");
  try {
    const result = await host("retryAttachment", { threadId, snapshotId: source.snapshotId });
    if (!result.attached) throw uiError(msg("retryLinkFailed"));
    if (connectorScope === scope) await updateSavedSource(threadId, { ...source, association: "linked" }, scope);
    if (chat.value === threadId) status("source-action-status", msg("retryLinkDone"), "success");
  } catch {
    if (chat.value === threadId) status("source-action-status", msg("retryLinkFailed"), "error");
  } finally {
    button.disabled = false;
  }
}

function iconControl(tag, name, key) {
  const node = create(tag);
  node.className = "icon-button";
  node.dataset.title = node.dataset.label = key;
  node.title = t(key);
  node.setAttribute("aria-label", node.title);
  drawIcon(node, name);
  return node;
}

const shortDate = value => new Date(value).toLocaleDateString(language, {
  year: "numeric", month: "short", day: "numeric",
});
let cacheTime;
function displayCacheTime(value) {
  cacheTime = value;
  element("cache-time").textContent = value ? t("cacheUpdated", {
    time: new Date(value).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" }),
  }) : "";
}

function sourceRow(source, threadId) {
  const url = new URL(source.url);
  const row = create("li");
  const isExcerpt = source.kind === "excerpt";
  const link = isExcerpt ? create("button") : browserLink(url.href);
  if (isExcerpt) {
    link.type = "button";
    link.addEventListener("click", () => jumpToPassage(url.href, savedPassage(url.href), true));
  }
  link.className = "source-link";
  const content = create("span");
  const title = create("strong", source.title || url.hostname + url.pathname);
  title.className = "source-title";
  const type = { page: "sourceTypePage", summary: "sourceTypeSummary", excerpt: "sourceTypeExcerpt" }[sourceType(source)];
  const kind = localizedText(create("span"), type);
  kind.className = "source-kind";
  const domain = create("span", url.hostname);
  domain.className = "source-site";
  const arrow = create("span");
  drawIcon(arrow, isExcerpt ? "target" : "external");
  arrow.className = "source-arrow";
  arrow.setAttribute("aria-hidden", "true");
  const meta = create("span");
  meta.className = "source-meta";
  meta.append(kind, domain);
  if (source.savedAt) meta.append(create("span", shortDate(source.savedAt)));
  link.title = title.textContent;
  content.append(title, meta);
  link.append(content, arrow);
  const more = create("details");
  more.className = "row-tools";
  more.append(iconControl("summary", "more", "rowMore"));
  const copyURL = localizedText(create("button"), "copyURL");
  copyURL.className = "text-button";
  copyURL.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url.href);
      status("source-action-status", msg("urlCopied"), "success");
    } catch { status("source-action-status", msg("copyURLFailed"), "error"); }
  });
  const actions = create("div");
  actions.className = "preview-actions";
  actions.append(copyURL);
  more.append(actions);
  row.append(link, more);
  if (source.snapshotId) {
    const relation = create("div");
    relation.className = "source-relation";
    const state = source.association ?? "unknown";
    const badge = localizedText(create("span"), {
      linked: "sourceLinked", local: "sourceLocal", unknown: "sourceLinkUnknown",
    }[state]);
    badge.dataset.association = state;
    relation.append(badge);
    if (state !== "linked") {
      const retry = localizedText(create("button"), "retryLink");
      retry.type = "button";
      retry.className = "text-button";
      retry.addEventListener("click", () => retrySourceLink(retry, source, threadId));
      relation.append(retry);
    }
    const scope = connectorScope;
    const action = (label, handler, star = false) => {
      const button = star ? iconControl("button", "star", label) : localizedText(create("button"), label);
      if (star) {
        button.classList.add("favorite");
        button.setAttribute("aria-pressed", String(Boolean(source.favorite)));
      } else button.className = "text-button";
      button.addEventListener("click", async () => {
        if (!activeSelection(threadId, scope) || !await verifyConnection()) return;
        button.disabled = true;
        try {
          await handler();
          if (activeSelection(threadId, scope)) await loadSources(true);
        } catch { status("source-action-status", msg("connectorRequest"), "error"); }
        finally { button.disabled = false; }
      });
      (star ? row : actions).append(button);
    };
    action(source.favorite ? "unfavorite" : "favorite", () => host("editSource", { threadId, snapshotId: source.snapshotId, favorite: !source.favorite }), true);
    action("editNote", async () => {
      const note = prompt(t("editNote"), source.note || "");
      if (note !== null) await host("editSource", { threadId, snapshotId: source.snapshotId, note: note.slice(0, 2000) });
    });
    if (state === "linked") action("unlinkSource", () =>
      confirm(t("unlinkConfirm")) && host("unlinkSource", { threadId, snapshotId: source.snapshotId }));
    if (state !== "linked") row.append(relation);
    more.append(sourcePreview(source, threadId));
  }
  return row;
}

function sourceGroupKey(item, url = new URL(item.url)) {
  return (item.association === "linked" ? "chat:" : "local:") + url.href;
}

function mergeSources(sources) {
  const links = new Map();
  for (const source of sources) {
    try {
      const url = new URL(source.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
      const key = source.snapshotId || sourceGroupKey(source, url);
      const current = links.get(key);
      if (!current || (!current.title && source.title)) {
        links.set(key, {
          url: source.url, title: typeof source.title === "string" ? source.title : "",
          snapshotId: source.snapshotId ?? current?.snapshotId, kind: source.kind ?? current?.kind,
          savedAs: source.savedAs ?? current?.savedAs, summaryModel: source.summaryModel ?? current?.summaryModel,
          association: source.association ?? "unknown",
          savedAt: source.savedAt ?? current?.savedAt, favorite: source.favorite === true, note: source.note ?? current?.note,
        });
      }
    } catch {
      // Older helpers may return non-web attachment records.
    }
  }
  const results = [...links.values()];
  const snapshotURLs = new Set(results.filter(source => source.snapshotId).map(item => sourceGroupKey(item)));
  return results.filter(source => source.snapshotId || !snapshotURLs.has(sourceGroupKey(source)));
}

// Old indexes mixed conversation URLs with attachments and cannot identify their origin.
const cacheKey = (threadId, scope = connectorScope) => scope ? "sources:codex:v2:" + scope + ":" + threadId : null;

async function cachedSources(threadId, scope = connectorScope) {
  const key = cacheKey(threadId, scope);
  if (!key) return null;
  return sourceCache.get(key) ?? (cacheEnabled ? await cacheGet(key) : null);
}

async function storeSources(threadId, sources, generation = null, scope = connectorScope) {
  const key = cacheKey(threadId, scope);
  if (!key) return;
  const record = { updatedAt: Date.now(), sources };
  sourceCache.set(key, record);
  while (sourceCache.size > 20) sourceCache.delete(sourceCache.keys().next().value);
  if (cacheEnabled && generation !== null) await cachePut(key, record, generation);
}

function fetchSources(threadId) {
  if (sourceLoads.has(threadId)) return sourceLoads.get(threadId);
  const scope = connectorScope;
  const epoch = cacheEpoch;
  const request = (async () => {
    const generation = cacheEnabled ? await cacheGeneration() : null;
    if (connectorScope !== scope) return {sources: [], incomplete: true};
    const feeds = await Promise.allSettled([
      readPages("listNativeSources", { threadId, linksOnly: true }, "sources"),
      readPages("listSources", { threadId }, "sources"),
      readPages("listImportedLinks", { threadId }, "sources"),
    ]);
    const [native, saved, imported] = feeds;
    const linked = new Set((native.value ?? []).map(item => item.linkedSnapshotId).filter(Boolean));
    const snapshots = (saved.value ?? []).map(source => ({
      ...source,
      association: linked.has(source.snapshotId) ? "linked" : native.status === "fulfilled" ? "local" : "unknown",
    }));
    const sources = mergeSources([
      ...(native.value ?? []).map(item => ({ ...item, association: "linked" })),
      ...snapshots,
      ...(imported.value ?? []).map(item => ({ ...item, association: "local" })),
    ]);
    const incomplete = feeds.some(feed => feed.status === "rejected");
    if (!incomplete && connectorScope === scope && cacheEpoch === epoch) await storeSources(threadId, sources, generation, scope);
    return { sources, incomplete };
  })().finally(() => { if (sourceLoads.get(threadId) === request) sourceLoads.delete(threadId); });
  sourceLoads.set(threadId, request);
  return request;
}

let sourceReady = false;
let sourcesIncomplete = false;
let localView = false;
function selectWebView(local) {
  localView = local;
  element("linked-web").setAttribute("aria-pressed", String(!local));
  element("local-web").setAttribute("aria-pressed", String(local));
  sourceSearch.value = "";
  sourceTypeFilter.value = "";
  applySourceFilter();
  if (!displayedSources.length && !sourcesIncomplete && sourceReady) showSourceCount(0);
}
element("linked-web").addEventListener("click", () => selectWebView(false));
element("local-web").addEventListener("click", () => selectWebView(true));
for (const name of ["filter", "more"]) {
  const button = element(name + "-toggle");
  const tools = element(name + "-tools");
  button.addEventListener("click", () => {
    tools.hidden = !tools.hidden;
    button.setAttribute("aria-expanded", String(!tools.hidden));
  });
}

function applySourceFilter() {
  const query = sourceSearch.value.trim().toLocaleLowerCase();
  const type = sourceTypeFilter.value;
  const linkedCount = displayedSources.filter(item => item.association === "linked").length;
  element("linked-count").textContent = sourcesIncomplete ? "–" : linkedCount;
  element("local-count").textContent = sourcesIncomplete ? "–" : displayedSources.length - linkedCount;
  const group = displayedSources.filter(item => (item.association !== "linked") === localView);
  const filtered = group.filter(source => {
    if (type && sourceType(source) !== type) return false;
    const domain = new URL(source.url).hostname;
    return !query || (source.title + " " + domain).toLocaleLowerCase().includes(query);
  });
  element("source-tools").hidden = !displayedSources.length;
  exportButton.disabled = exporting || !displayedSources.length || displayedSourceThread !== chat.value;
  const sort = element("source-sort").value;
  filtered.sort((a, b) => {
    if (sort === "title") return a.title.localeCompare(b.title);
    if (sort === "domain") return new URL(a.url).hostname.localeCompare(new URL(b.url).hostname);
    if (sort === "favorite" && Boolean(a.favorite) !== Boolean(b.favorite)) return Number(b.favorite) - Number(a.favorite);
    return (b.savedAt ?? "").localeCompare(a.savedAt ?? "");
  });
  element("export-format").hidden = !connectorCapabilities?.obsidianExport;
  const previous = new Map();
  if (connectorCapabilities?.snapshotDiff) {
    const last = new Map();
    const history = group.filter(item => item.snapshotId && item.kind !== "excerpt" && item.savedAt);
    for (const item of history.sort((a, b) => a.savedAt.localeCompare(b.savedAt))) {
      previous.set(item, last.get(item.url));
      last.set(item.url, item);
    }
  }
  element("source-list").replaceChildren(...filtered.map(source => {
    const row = sourceRow(source, displayedSourceThread);
    if (previous.get(source)) {
      row.querySelector(".row-tools").append(comparison(source, previous.get(source), displayedSourceThread, connectorScope));
    }
    return row;
  }));
  status("source-filter-status", query || type
    ? msg(filtered.length ? "sourceFilterCount" : "sourceFilterEmpty", {
      count: filtered.length, total: group.length,
    }) : !group.length && displayedSources.length && !sourcesIncomplete
      ? msg(localView ? "noLocalWeb" : "noSources") : "");
}

function renderSources(sources, partial = false) {
  if (sourcesIncomplete === partial && sources.length && JSON.stringify(displayedSources) === JSON.stringify(sources)) return;
  sourcesIncomplete = partial;
  displayedSources = sources;
  applySourceFilter();
  updateSave();
}

function sendExportLinks(port, sources) {
  const encoder = new TextEncoder();
  const byteLimit = 1_000_000; // Same per-frame input limit as native/host.py.
  const action = "exportChatLinks";
  const overhead = encoder.encode(JSON.stringify({ action, links: [] })).length;
  let links = [];
  let bytes = overhead;
  for (const { url, title } of sources) {
    const link = { url, title: title.slice(0, 500).replace(/[\uD800-\uDBFF]$/u, "") };
    const cost = encoder.encode(JSON.stringify(link)).length + 1; // Reserve one comma.
    if (overhead + cost > byteLimit) throw uiError(msg("exportTooLarge"));
    if (links.length === 32 || bytes + cost > byteLimit) {
      port.postMessage({ action, links });
      links = [];
      bytes = overhead;
    }
    links.push(link);
    bytes += cost;
  }
  if (links.length) port.postMessage({ action, links });
}

function exportFromCache(threadId, chatName, sources) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative(hostName);
    port.onMessage.addListener(response => {
      if (response?.ok) resolve(response.data);
      else reject(uiError(connectorError(response?.error)));
      port.disconnect();
    });
    port.onDisconnect.addListener(() => {
      reject(new Error(chrome.runtime.lastError?.message || "Export connection closed."));
    });
    try {
      const format = connectorCapabilities?.obsidianExport ? element("export-format").value : "markdown";
      port.postMessage({ action: "exportChatBegin", ...context(), threadId, chatName, format });
      sendExportLinks(port, sources);
      port.postMessage({ action: "exportChatCommit" });
    } catch (error) {
      reject(error);
      port.disconnect();
    }
  });
}

async function exportSelectedChat() {
  const threadId = chat.value;
  if (!threadId || chat.disabled || exporting || displayedSourceThread !== threadId) return;
  exporting = true;
  exportButton.disabled = true;
  revealButton.hidden = true;
  exportResult = undefined;
  status("source-action-status", msg("exportingChat"));
  try {
    const { snapshots, links, skipped, ...file } = await exportFromCache(threadId, selectedChatName(), displayedSources);
    if (chat.value !== threadId) return;
    exportResult = file;
    revealButton.hidden = false;
    const key = skipped ? "exportedWithSkips" : "exportedChat";
    status("source-action-status", msg(key, { snapshots, links, skipped: skipped ?? 0 }), "success");
  } catch (error) {
    if (chat.value === threadId) status("source-action-status", error.localized ?? msg("exportFailed"), "error");
  } finally {
    exporting = false;
    exportButton.disabled = !displayedSources.length || displayedSourceThread !== chat.value;
  }
}

function showSourceCount(count) {
  sourceReady = true;
  status("source-status", count ? "" : msg(localView ? "noLocalWeb" : "noSources"));
}

const sourceControlsActive = () => {
  const list = element("source-list");
  return Boolean(list.querySelector("details[open]") || list.contains(document.activeElement));
};

async function loadSources(refresh = false, alreadyVerified = false, background = false) {
  if (!connected) return;
  const version = ++sourceVersion;
  const threadId = chat.value;
  const scope = connectorScope;
  element("source-header").hidden = !threadId;
  openChat.disabled = !threadId || chat.disabled || openingChat;
  refreshSources.disabled = !threadId || chat.disabled || refresh || sourceLoads.has(threadId);
  if (displayedSourceThread !== threadId) {
    displayedSourceThread = threadId;
    sourceReady = false;
    displayCacheTime(null);
    for (const name of ["filter", "more"]) {
      element(name + "-toggle").setAttribute("aria-expanded", "false");
      element(name + "-tools").hidden = true;
    }
    renderSources([]);
    selectWebView(false);
    status("open-chat-status", "");
    status("source-action-status", "");
    exportResult = undefined;
    revealButton.hidden = true;
    status("source-status", msg(threadId ? "loadingSources" : "selectDestination"));
  }
  if (!threadId) return;

  const active = () => version === sourceVersion && activeSelection(threadId, scope);
  if ((!alreadyVerified && !await verifyConnection()) || !active()) return;
  const cached = await cachedSources(threadId);
  if (!active()) return;
  if (background && sourceControlsActive()) return;
  if (cached) {
    renderSources(cached.sources, false);
    displayCacheTime(cached.updatedAt);
    if (!refresh && !sourceLoads.has(threadId) && Date.now() - cached.updatedAt < 300_000) {
      refreshSources.disabled = chat.disabled;
      showSourceCount(cached.sources.length);
      return;
    }
  } else displayCacheTime(null);

  sourceReady = false;
  refreshSources.disabled = true;
  status("source-status", msg(cached ? "refreshingSources" : "loadingSources"));
  const { sources, incomplete } = await fetchSources(threadId);
  if (!active()) return;
  refreshSources.disabled = chat.disabled;
  if (background && sourceControlsActive()) {
    showSourceCount(displayedSources.length);
    return;
  }
  if (incomplete) {
    if (!await verifyConnection() || !active()) return;
    if (background && sourceControlsActive()) {
      showSourceCount(displayedSources.length);
      return;
    }
    renderSources(cached ? mergeSources([...sources, ...cached.sources]) : sources, true);
    status("source-status", msg(cached ? "sourceRefreshError" : "someSources"), "error");
  } else {
    renderSources(sources);
    showSourceCount(sources.length);
    displayCacheTime(Date.now());
  }
}

async function updateSavedSource(threadId, source, scope) {
  const matches = () => connectorScope === scope && connected;
  await sourceLoads.get(threadId);
  if (!matches()) return;
  const cached = await cachedSources(threadId, scope);
  if (!matches()) return;
  if (cached) {
    const old = cached.sources.find(item => source.snapshotId && item.snapshotId === source.snapshotId);
    const merged = mergeSources([{ ...old, ...source }, ...cached.sources]);
    await storeSources(threadId, merged, null, scope);
    if (activeSelection(threadId, scope)) renderSources(merged);
  }
  if (activeSelection(threadId, scope)) await loadSources(true);
}

async function copyOverview() {
  const page = currentPage;
  if (!page) return;
  const text = overviewMarkdown(selectedOverview(page)?.overview ?? buildOverview(page));
  try {
    await navigator.clipboard.writeText(text);
    if (page === currentPage) status("summary-action-status", msg("summaryCopied"), "success");
  } catch {
    if (page === currentPage) status("summary-action-status", msg("summaryCopyError"), "error");
  }
}

async function savePage(summaryOnly = false) {
  const page = currentPage, threadId = chat.value, scope = connectorScope;
  if (!page || !threadId || chat.disabled || saving || !await verifyConnection()
      || saving || page !== currentPage || !activeSelection(threadId, scope)) return;
  const version = captureVersion;
  const { url, title, archived } = currentPage;
  const truncated = currentPage.truncated || archived.truncated;
  const summary = selectedOverview(currentPage);
  const savedAs = summaryOnly ? "summary" : "page";
  const destinationName = selectedChatName();
  const feedback = summaryOnly ? "summary-action-status" : "save-status";
  const overview = summary?.overview ?? buildOverview(currentPage);
  saving = true;
  updateSave();
  status(feedback, msg("saving"));
  try {
    const result = await host("saveSource", {
      threadId, url, title, body: archived.body, bodyFormat: "markdown-v3", linksTruncated: archived.linksTruncated, overview, truncated,
      attachToChat: true, replaceSummary: true, includeSnapshot: true, savedAs,
      summaryModel: summary?.model, summaryMode: summary?.mode, summaryLanguage: summary?.language, summaryTruncated: Boolean(summary && (truncated || summary.inputTruncated)),
    });
    if (version === captureVersion && threadId === chat.value) {
      if (result.duplicate) {
        status(feedback, msg("alreadyAttached", {chat: destinationName}), "success");
      } else if (result.attached) {
        status(feedback, msg(summaryOnly ? "savedSummaryTo" : "savedPageTo", {
          chat: destinationName, summary: msg(summary ? "aiSummaryType" : "localSummaryType"),
        }), "success");
      } else {
        status(feedback, msg(result.attached === false ? "attachRetry" : "attachUpgrade"), "error");
      }
    }
    if (connectorScope === scope) await updateSavedSource(threadId, {
      url, title, snapshotId: result.snapshotId, savedAs, savedAt: result.savedAt || new Date().toISOString(), summaryModel: summary?.model,
      association: result.attached === true ? "linked" : result.attached === false ? "local" : "unknown",
    }, scope);
  } catch (error) {
    if (version === captureVersion && threadId === chat.value) status(feedback, errorText(error), "error");
  } finally {
    saving = false;
    updateSave();
  }
}

function closeExcerpt() {
  draftExcerpt = undefined;
  excerptForm.hidden = true;
  element("excerpt-note").value = "";
  updateSave();
}

async function clipSelection() {
  const page = currentPage;
  if (!page) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id !== page.tabId) throw uiError(msg("noSelection"));
    const target = page.documentId ? { tabId: tab.id, documentIds: [page.documentId] } : { tabId: tab.id };
    const [result] = await chrome.scripting.executeScript({ target, func: readPageSelection });
    if (page !== currentPage) return;
    const selection = result?.result;
    if (!selection || pageIdentity(selection.url) !== pageIdentity(page.url)) throw uiError(msg("noSelection"));
    const firstLine = selection.text.split(/\r?\n/u).find(line => line.trim());
    const url = passageURL(selection.url, { id: selection.id, quote: firstLine });
    if (url.length > 3000) {
      status("summary-action-status", msg("excerptUrlTooLong"), "error");
      return;
    }
    draftExcerpt = { ...selection, url };
    element("excerpt-origin").textContent = selection.title || new URL(selection.url).hostname;
    element("excerpt-text").textContent = selection.text;
    element("excerpt-note").value = "";
    excerptForm.hidden = false;
    updateSave();
    status("summary-action-status", selection.truncated ? msg("selectionTruncated") : "");
    element("excerpt-note").focus();
  } catch {
    if (page === currentPage) status("summary-action-status", msg("noSelection"), "error");
  }
}

async function storeExcerpt(event) {
  event.preventDefault();
  const excerpt = draftExcerpt;
  const threadId = chat.value, scope = connectorScope;
  if (!excerpt || !threadId || chat.disabled || saving || !await verifyConnection()
      || saving || draftExcerpt !== excerpt || !activeSelection(threadId, scope)) return;
  const destinationName = selectedChatName();
  saving = true;
  updateSave();
  status("summary-action-status", msg("saving"));
  try {
    const result = await host("saveExcerpt", {
      threadId, title: excerpt.title, url: excerpt.url, excerpt: excerpt.text, note: element("excerpt-note").value,
    });
    if (draftExcerpt === excerpt && chat.value === threadId) {
      status("summary-action-status", msg(result.attached ? "excerptSavedTo" : "attachRetry", { chat: destinationName }), result.attached ? "success" : "error");
      if (result.attached) closeExcerpt();
    }
    if (connectorScope === scope) await updateSavedSource(threadId, {
      url: excerpt.url, title: excerpt.title, snapshotId: result.snapshotId, kind: "excerpt",
      association: result.attached === true ? "linked" : result.attached === false ? "local" : "unknown",
    }, scope);
  } catch (error) {
    if (draftExcerpt === excerpt && chat.value === threadId) status("summary-action-status", errorText(error), "error");
  } finally {
    saving = false;
    updateSave();
  }
}

async function openSelectedChat() {
  const threadId = chat.value;
  if (!threadId || chat.disabled || openingChat || !await verifyConnection()) return;
  openingChat = true;
  openChat.disabled = true;
  status("open-chat-status", "");
  try {
    await host("openChat", { threadId });
  } catch {
    if (threadId === chat.value) status("open-chat-status", msg("openChatError"), "error");
  } finally {
    openingChat = false;
    openChat.disabled = !chat.value || chat.disabled;
  }
}

let documentGeneration = 0;
let documentBusy = false;

function activeSelection(thread, scope) {
  return connected && chat.value === thread && connectorScope === scope;
}

async function loadDocuments() {
  const generation = ++documentGeneration;
  const threadId = chat.value;
  element("document-list").replaceChildren();
  if (!threadId || !connected || !await verifyConnection()) {
    status("document-status", msg("selectDestination"));
    return;
  }
  const scope = connectorScope;
  const active = () => generation === documentGeneration && activeSelection(threadId, scope);
  status("document-status", msg("documentLoading"));
  try {
    const rows = await readPages("listDocuments", { threadId }, "documents");
    if (!active()) return;
    const list = element("document-list");
    for (const record of rows) {
      const row = create("li");
      const heading = create("strong", record.title);
      const meta = create("p", record.kind.toUpperCase() + "  ");
      const stamp = create("time", shortDate(record.savedAt));
      stamp.dateTime = record.savedAt;
      meta.append(stamp);
      meta.className = "source-site";
      const details = create("details");
      const summary = localizedText(create("summary"), "documentSummary");
      const content = create("div");
      content.className = "source-preview";
      details.append(summary, content);
      details.addEventListener("toggle", async () => {
        if (!details.open || content.childElementCount) return;
        const feedback = create("p");
        localizedText(feedback, "previewLoading");
        content.append(feedback);
        try {
          if (!await verifyConnection() || !active()) return;
          const args = { threadId, documentId: record.id };
          const entry = await host("readDocument", args);
          if (!active()) return;
          content.replaceChildren();
          const overview = buildOverview({ blocks: entry.sections.flatMap(section => [
            { kind: "heading", level: 2, text: section.label }, { kind: "text", text: section.text },
          ]) });
          const result = create("pre", entry.summary || overviewMarkdown(overview));
          result.className = "source-preview-text";
          const truncation = create("p");
          truncation.className = "source-site";
          truncation.hidden = !entry.truncated && !entry.summaryTruncated;
          truncation.textContent = t("shortened", { label: t("documentSummary") });
          const actions = create("div");
          actions.className = "preview-actions";
          const open = localizedText(create("button"), "openDocument");
          const copy = localizedText(create("button"), "copySummary");
          open.addEventListener("click", async () => {
            if (active() && await verifyConnection()) {
              try { await host("openDocument", args); }
              catch { status("document-status", msg("documentFailed"), "error"); }
            }
          });
          copy.addEventListener("click", () => navigator.clipboard.writeText(result.textContent));
          actions.append(open, copy);
          if (!entry.attached) {
            const retry = localizedText(create("button"), "retryLink");
            retry.addEventListener("click", async () => {
              if (!active() || !await verifyConnection()) return;
              try {
                const linked = await host("retryDocumentLink", args);
                status("document-status", msg(linked.attached ? "retryLinkDone" : "attachRetry"), linked.attached ? "success" : "error");
                if (linked.attached) retry.remove();
              } catch { status("document-status", msg("documentFailed"), "error"); }
            });
            actions.append(retry);
          }
          const controls = create("div");
          controls.className = "document-summary-controls preview-actions";
          const model = create("select");
          model.dataset.label = "model";
          model.setAttribute("aria-label", t("model"));
          const ai = localizedText(create("button"), "generate");
          ai.addEventListener("click", async () => {
            if (!active() || controls.dataset.busy === "true" || !canSummarize()) return;
            controls.dataset.busy = "true";
            updateDocumentSummaryControls(controls);
            try {
              if (!await verifyConnection() || !active() || !canSummarize() || !models.has(model.value)) return;
              const config = summaryConfig(model.value);
              const input = summaryInput(documentText(entry), config.language);
              const response = await host("summarize", { ...config, scope, title: entry.title.slice(0, 500), body: input.body });
              // Eligibility gates new model requests. A completed, verified
              // result can still be stored in the same destination.
              if (!active()) return;
              const truncated = entry.truncated || input.truncated || response.inputTruncated;
              await host("saveDocumentSummary", { ...args, scope, overview: response.overview, model: config.model,
                mode: config.mode, language: config.language, truncated });
              if (active()) {
                result.textContent = overviewMarkdown(response.overview);
                truncation.hidden = !truncated;
                status("document-status", msg("documentSummarySaved"), "success");
              }
            } catch { if (active()) status("document-status", msg("documentFailed"), "error"); }
            finally {
              delete controls.dataset.busy;
              updateDocumentSummaryControls(controls);
            }
          });
          controls.append(model, ai);
          updateDocumentSummaryControls(controls);
          actions.append(controls);
          content.append(result, truncation, actions);
          const location = create("details");
          location.append(localizedText(create("summary"), "previewSummary"));
          const jump = create("select");
          jump.setAttribute("aria-label", t("jumpSection"));
          jump.append(placeholder("jumpSection"), ...entry.sections.map((section, index) => new Option(section.label, String(index))));
          jump.value = "";
          location.append(jump);
          const labels = [];
          jump.addEventListener("change", () => labels[Number(jump.value)]?.scrollIntoView({ block: "start" }));
          for (const section of entry.sections) {
            const label = create("strong", section.label);
            labels.push(label);
            const body = create("pre", section.text);
            body.className = "source-preview-text";
            if (entry.kind === "pdf" && entry.url && /^Page \d+$/.test(section.label)) {
              const url = new URL(entry.url);
              url.hash = "page=" + section.label.split(" ")[1];
              const link = create("button", section.label);
              link.className = "text-button";
              link.addEventListener("click", async () => {
                const [tab] = await chrome.tabs.query({ active: true, windowId: panelWindowId });
                if (tab?.id) await chrome.tabs.update(tab.id, { url: url.href });
              });
              label.replaceChildren(link);
            }
            location.append(label, body);
          }
          content.append(location);
        } catch {
          content.replaceChildren(localizedText(feedback, "documentFailed"));
        }
      });
      row.append(heading, meta, details);
      list.append(row);
    }
    status("document-status", rows.length ? "" : msg("documentEmpty"));
  } catch {
    if (active()) status("document-status", msg("documentFailed"), "error");
  }
}

async function importDocument(file, url = "") {
  const threadId = chat.value, scope = connectorScope;
  if (!file || documentBusy || !threadId || !await verifyConnection()
      || documentBusy || !activeSelection(threadId, scope)) return;
  if (url) {
    try {
      const parsed = new URL(url);
      if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error();
      url = parsed.href;
    } catch {
      status("document-status", msg("documentFailed"), "error");
      return;
    }
  }
  documentBusy = true;
  status("document-status", msg("documentImporting"));
  try {
    const params = { scope, threadId, url };
    if (/\.pdf$/i.test(file.name) && !connectorCapabilities.pdf) {
      if (!connectorCapabilities.pdfText) {
        status("document-status", msg("upgradeConnector"), "error");
        return;
      }
      try {
        params.pdfText = await pdfText(file);
      } catch {
        status("document-status", msg("pdfUnreadable"), "error");
        return;
      }
      if (!activeSelection(threadId, scope) || !await verifyConnection() || !activeSelection(threadId, scope)) return;
    }
    const imported = await transferFile("documentBegin", params, file, 50 * 1024 * 1024);
    if (activeSelection(threadId, scope)) {
      await loadDocuments();
      status("document-status", msg(!imported.attached ? "attachRetry" : "documentImported"), imported.attached ? "success" : "error");
    }
  } catch {
    if (activeSelection(threadId, scope)) status("document-status", msg("documentFailed"), "error");
  } finally { documentBusy = false; }
}

async function importCaptions() {
  const threadId = chat.value, scope = connectorScope;
  if (!activeSelection(threadId, scope)) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId: panelWindowId });
    if (!tab?.id || !/^https?:\/\//i.test(tab.url || "")) throw new Error();
    const [reply] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: captureLoadedCaptions });
    const data = reply?.result;
    const [current] = await chrome.tabs.query({ active: true, windowId: panelWindowId });
    if (!data || current?.id !== tab.id || pageIdentity(data.url) !== pageIdentity(tab.url)
        || pageIdentity(current.url) !== pageIdentity(tab.url)) throw new Error();
    if (!activeSelection(threadId, scope)) return;
    await importDocument(new File([data.text], (data.title || "Captions") + ".vtt", { type: "text/vtt" }), data.url);
  } catch { status("document-status", msg("noCaptions"), "error"); }
}

async function backup(projectWide) {
  const selected = chat.value, scope = connectorScope;
  if (exporting || !selected || !await verifyConnection() || !activeSelection(selected, scope)) return;
  const threadIds = projectWide ? (projects.get(project.value) ?? []).map(item => item.id) : [selected];
  exporting = true;
  status("source-action-status", msg("exportingChat"));
  try {
    const result = await host("backupExport", { threadIds, name: projectWide ? project.selectedOptions[0].textContent : selectedChatName() });
    if (activeSelection(selected, scope)) {
      exportResult = result;
      revealButton.hidden = false;
      status("source-action-status", msg("backupDone"), "success");
    }
  } catch { status("source-action-status", msg("exportFailed"), "error"); }
  finally { exporting = false; }
}

async function restoreBackup(file) {
  const threadId = chat.value, scope = connectorScope;
  if (!file || exporting || !threadId || !await verifyConnection() || !activeSelection(threadId, scope) || !confirm(t("backupConfirm"))) return;
  exporting = true;
  try {
    await transferFile("backupImportBegin", { ...context(), threadId }, file, 100 * 1024 * 1024);
    if (activeSelection(threadId, scope)) {
      await loadSources(true);
      status("source-action-status", msg("importDone"), "success");
    }
  } catch { status("source-action-status", msg("documentFailed"), "error"); }
  finally { exporting = false; }
}

function showDocuments() {
  document.querySelector("main").scrollTop = 0;
  element("overview").hidden = true;
  element("sources").hidden = true;
  element("documents").hidden = false;
  element("overview-tab").setAttribute("aria-pressed", "false");
  element("sources-tab").setAttribute("aria-pressed", "false");
  element("documents-tab").setAttribute("aria-pressed", "true");
  loadDocuments();
}


function showSources(active) {
  document.querySelector("main").scrollTop = 0;
  element("documents").hidden = true;
  element("documents-tab").setAttribute("aria-pressed", "false");
  element("overview").hidden = active;
  element("sources").hidden = !active;
  element("overview-tab").setAttribute("aria-pressed", String(!active));
  element("sources-tab").setAttribute("aria-pressed", String(active));
  if (active) loadSources();
}

let pendingUpdate;
function showUpdate() {
  const button = element("settings");
  button.classList.toggle("has-update", Boolean(pendingUpdate));
  button.title = pendingUpdate ? t("openUpdate", pendingUpdate) : t("settings");
  button.setAttribute("aria-label", button.title);
}

function applyLanguage() {
  localizeDocument(language);
  showUpdate();
  for (const [id, message] of statuses) element(id).textContent = translate(message, language);
  if (displayedSources.length) applySourceFilter();
  if (cacheTime) displayCacheTime(cacheTime);
  for (const stamp of document.querySelectorAll("#document-list time")) stamp.textContent = shortDate(stamp.dateTime);
  element("connection").title = element("connection").textContent;
  if (currentPage) showOverview(currentPage, false);
  updateSave();
}

element("settings").addEventListener("click", () => {
  const opening = pendingUpdate
    ? chrome.tabs.create({ url: chrome.runtime.getURL("settings.html#updates") })
    : chrome.runtime.openOptionsPage();
  opening.catch(() => status("chat-status", msg("settingsOpenError"), "error"));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.interfaceLanguage) {
    language = normalizeLanguage(changes.interfaceLanguage.newValue);
    applyLanguage();
  }
  if (area !== "local") return;
  if (changes.releaseCheck) {
    pendingUpdate = availableUpdate(changes.releaseCheck.newValue);
    showUpdate();
  }
  if (changes.theme) applyTheme(changes.theme.newValue || "system");
  if (changes.persistCache || changes.cacheReset) {
    ++cacheEpoch;
    cacheEnabled = changes.persistCache ? changes.persistCache.newValue !== false : cacheEnabled;
    sourceCache.clear();
    if (currentPage) { delete currentPage.summary; showOverview(currentPage); }
  }
  if (changes.storageRevision) {
    connectorScope = null;
    connected = false;
    updateSummaryControls();
    sourceCache.clear();
    sourceLoads.clear();
    ++sourceVersion;
    ++documentGeneration;
    displayedSourceThread = "";
    renderSources([]);
    element("document-list").replaceChildren();
    if (currentPage) { delete currentPage.summary; showOverview(currentPage); }
    loadChats();
  }
  for (const [key, id] of [["summaryMode", "summary-mode"], ["summaryLanguage", "summary-language"], ["summaryInstruction", "summary-instruction"]]) {
    if (changes[key]) element(id).value = changes[key].newValue;
  }
  element("summary-instruction").hidden = element("summary-mode").value !== "custom";
  if (changes.summaryMode || changes.summaryLanguage || changes.summaryInstruction || changes.lastSummaryModel) {
    if (changes.lastSummaryModel) {
      modelSelect.value = models.has(changes.lastSummaryModel.newValue) ? changes.lastSummaryModel.newValue : "";
      updateSummaryControls();
    }
    restoreSummary();
  }
});
element("capture").addEventListener("click", () => capture(undefined, { duringLoad: true }));
retry.addEventListener("click", loadChats);
element("change-destination").addEventListener("click", () => {
  editingDestination = !editingDestination;
  updateDestination();
  if (editingDestination) project.focus();
});
searchToggle.addEventListener("click", () => toggleSearch(element("chat-search").hidden));
search.addEventListener("input", () => updateChats());
save.addEventListener("click", () => savePage());
saveSummary.addEventListener("click", () => savePage(true));
element("copy-summary").addEventListener("click", copyOverview);
element("clip-selection").addEventListener("click", clipSelection);
element("close-excerpt").addEventListener("click", closeExcerpt);
excerptForm.addEventListener("submit", storeExcerpt);
regenerate.addEventListener("click", () => generateSummary(true));
openChat.addEventListener("click", openSelectedChat);
refreshSources.addEventListener("click", () => loadSources(true));
sourceSearch.addEventListener("input", applySourceFilter);
sourceTypeFilter.addEventListener("change", applySourceFilter);
exportButton.addEventListener("click", exportSelectedChat);
revealButton.addEventListener("click", () => {
  if (exportResult) host("revealExport", { name: exportResult.name }).catch(() => {
    status("source-action-status", msg("revealExportFailed"), "error");
  });
});
element("quick-ai").addEventListener("click", () => {
  if (!summarize.disabled) generateSummary();
  else if (summaryTools.hidden) modelToggle.click();
  else modelSelect.focus();
});
modelToggle.addEventListener("click", () => {
  summaryTools.hidden = !summaryTools.hidden;
  modelToggle.setAttribute("aria-expanded", String(!summaryTools.hidden));
  if (!summaryTools.hidden && !modelSelect.disabled) modelSelect.focus();
});
summarize.addEventListener("click", () => generateSummary());
summaryView.addEventListener("click", () => {
  if (!currentPage?.summary) return;
  status("summary-action-status", "");
  currentPage.showLocal = !currentPage.showLocal;
  showOverview(currentPage);
});
modelSelect.addEventListener("change", () => {
  chrome.storage.local.set({ lastSummaryModel: modelSelect.value }).catch(() => {});
  updateSummaryControls();
  restoreSummary();
});
element("retry-models").addEventListener("click", loadModels);
project.addEventListener("change", () => {
  toggleSearch(false, "");
  chrome.storage.local.set({ lastProject: project.value, lastChat: "" }).catch(() => {});
  status("save-status", "");
  status("summary-action-status", "");
  if (!element("sources").hidden) loadSources();
  if (!element("documents").hidden) loadDocuments();
});
chat.addEventListener("change", () => {
  const focusCompact = Boolean(chat.value) && document.activeElement === chat;
  if (chat.value) editingDestination = false;
  chrome.storage.local.set({ lastProject: project.value, lastChat: chat.value }).catch(() => {});
  status("save-status", "");
  status("summary-action-status", "");
  updateSave();
  if (focusCompact) element("change-destination").focus();
  loadSources();
  if (!element("documents").hidden) loadDocuments();
});
element("overview-tab").addEventListener("click", () => showSources(false));
element("sources-tab").addEventListener("click", () => showSources(true));
function captureActiveTab(tabId) {
  activeTabId = tabId;
  clearCapturedPage();
  capture(tabId);
}
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (windowId === panelWindowId) captureActiveTab(tabId);
});
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  if (removedTabId === activeTabId) {
    captureActiveTab(addedTabId);
  } else if (activeTabId === undefined) {
    // The window's initial active-tab query may still be pending.
    captureActiveTab(undefined);
  }
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!tab.active || tab.windowId !== panelWindowId || (activeTabId !== undefined && activeTabId !== tabId)) return;
  const changedPage = change.url && (!currentPage || currentPage.tabId !== tabId
    || pageIdentity(change.url) !== pageIdentity(currentPage.url));
  if (change.status === "loading" || change.status === "complete" || changedPage) clearCapturedPage();
  // Hash routes and History API updates may change URL without a document load.
  if (change.status === "complete"
      || (changedPage && change.status !== "loading" && tab.status !== "loading")) capture(tabId);
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action === "captureCurrentTab" && message.windowId === panelWindowId) {
    capture(message.tabId, { duringLoad: true });
  }
  if (message?.action !== "selectionClipStatus" && message?.action !== "selectionClipStart") return;
  const page = currentPage;
  if (!page || sender.id !== chrome.runtime.id || sender.frameId !== 0
      || sender.tab?.id !== page.tabId || !sender.url
      || (page.documentId && sender.documentId !== page.documentId)
      || pageIdentity(sender.url) !== pageIdentity(page.url)) return;
  if (message.action === "selectionClipStatus") {
    respond({ label: t("selectionAction") });
  } else {
    showSources(false);
    clipSelection();
    respond({ ok: true });
  }
});
element("documents-tab").addEventListener("click", showDocuments);
element("refresh-documents").addEventListener("click", loadDocuments);
element("document-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  await importDocument(file, element("document-url").value.trim());
  event.target.value = "";
});
element("import-transcript").addEventListener("click", importCaptions);
element("backup-chat").addEventListener("click", () => backup(false));
element("backup-project").addEventListener("click", () => backup(true));
element("backup-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  await restoreBackup(file);
  event.target.value = "";
});
element("source-sort").addEventListener("change", applySourceFilter);
const directory = element("outline-controls");
function closeDirectory() {
  if (!directory.open) return;
  directory.open = false;
  directory.querySelector("summary").focus({ preventScroll: true });
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape") closeDirectory();
});
document.addEventListener("click", event => {
  if (!directory.contains(event.target)) directory.open = false;
});
for (const action of ["expand", "collapse"]) {
  element(action + "-sections").addEventListener("click", () => {
    element("sections").querySelectorAll("details").forEach(node => node.open = action === "expand");
    closeDirectory();
  });
}
element("section-jump").addEventListener("change", event => {
  closeDirectory();
  const node = element("sections").querySelector('details[data-section="' + Number(event.target.value) + '"]');
  if (node) { for (let parent = node; parent; parent = parent.parentElement) if (parent.tagName === "DETAILS") parent.open = true; node.scrollIntoView({ block: "start" }); }
});
for (const [key, id] of [["summaryMode", "summary-mode"], ["summaryLanguage", "summary-language"], ["summaryInstruction", "summary-instruction"]]) {
  element(id).addEventListener("change", () => {
    element("summary-instruction").hidden = element("summary-mode").value !== "custom";
    chrome.storage.local.set({ [key]: element(id).value }).catch(() => {});
    restoreSummary();
  });
}
setInterval(async () => {
  if (!connected || document.hidden || !await verifyConnection()) return;
  if (element("sources").hidden || !chat.value || sourceLoads.has(chat.value)) return;
  // Do not disturb an expanded preview or an actively focused source control.
  if (sourceControlsActive()) return;
  const scope = connectorScope, threadId = chat.value;
  const cached = await cachedSources(threadId, scope);
  if (!activeSelection(threadId, scope) || sourceControlsActive()) return;
  if (!cached || Date.now() - cached.updatedAt >= 300_000 ||
      JSON.stringify(displayedSources) !== JSON.stringify(cached.sources)) {
    await loadSources(false, true, true);
  }
}, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && connected) verifyConnection();
});
const preferences = await chrome.storage.local.get(null).catch(() => ({}));
language = normalizeLanguage(preferences.interfaceLanguage);
cacheEnabled = preferences.persistCache !== false;
element("summary-mode").value = ["quick", "deep", "technical", "study", "custom"].includes(preferences.summaryMode) ? preferences.summaryMode : "deep";
element("summary-language").value = ["zh", "en", "original"].includes(preferences.summaryLanguage) ? preferences.summaryLanguage : language;
element("summary-instruction").value = preferences.summaryInstruction || "";
element("summary-instruction").hidden = element("summary-mode").value !== "custom";
applyTheme(preferences.theme || "system");
pendingUpdate = availableUpdate(preferences.releaseCheck);
applyLanguage();
if (preferences.autoCheckUpdates === true) checkUpdates().catch(() => {});
capture();
loadChats();
