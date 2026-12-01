import { locatePassage, pageIdentity, passageURL, readPageSelection, savedPassage } from "./anchors.js";
import { capturePage } from "./capture.js";
import { connectorError, localizeDocument, msg, normalizeLanguage, translate } from "./i18n.js";
import { installSelectionClipper } from "./selection.js";
import { buildOverview, overviewMarkdown, summaryInput, toArchivedDocument, toDocument, verifiedTargets } from "./overview.js";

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
const statuses = new Map();
const t = (key, vars) => translate(msg(key, vars), language);

function status(id, message, state = "") {
  const node = element(id);
  statuses.set(id, message);
  node.textContent = translate(message, language);
  node.dataset.state = state;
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
let lastSummary;
let models = new Map();
let projects = new Map();

async function host(action, args = {}) {
  let response;
  try {
    response = await chrome.runtime.sendNativeMessage(hostName, { action, ...args });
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
  change.textContent = t(editingDestination ? "done" : "change");
  change.setAttribute("aria-expanded", String(editingDestination));
  element("excerpt-destination").textContent = name
    ? t("excerptDestination", { chat: name }) : t("selectDestination");
}

function updateSave() {
  const name = selectedChatName();
  save.disabled = !currentPage || !name || chat.disabled || saving;
  saveSummary.disabled = save.disabled;
  saveExcerpt.disabled = !draftExcerpt || !name || chat.disabled || saving;
  save.title = name ? t("savePageHint", { chat: name }) : t("selectDestination");
  saveSummary.title = name ? t("saveSummaryHint", { chat: name }) : t("selectDestination");
  updateDestination();
}

function renderOverview({ lead, sections }, pageURL) {
  element("lead").hidden = !lead.length;
  element("lead").replaceChildren(...lead.map(point => create("p", point)));
  const outline = element("sections");
  outline.replaceChildren();
  const stack = [];
  for (const section of sections) {
    while (stack.length && stack.at(-1).level >= section.level) stack.pop();
    const parent = stack.at(-1);
    const row = create("li");
    const details = create("details");
    details.open = true;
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
  modelToggle.hidden = true;
  summaryTools.hidden = true;
  modelToggle.setAttribute("aria-expanded", "false");
  status("summary-status", "");
  status("summary-action-status", "");
  element("summary-actions").hidden = true;
  element("lead").hidden = true;
  element("lead").replaceChildren();
  element("sections").replaceChildren();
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
    if (lastSummary?.url === page.url && lastSummary.body === page.body) {
      page.summary = lastSummary.summary;
    }
    currentPage = page;
    status("domain", new URL(page.url).hostname);
    element("domain").hidden = false;
    status("title", page.title || msg("untitledPage"));
    element("title").title = element("title").textContent;
    showOverview(page);
    modelToggle.hidden = false;
    const target = result.documentId ? { tabId: tab.id, documentIds: [result.documentId] } : { tabId: tab.id };
    chrome.scripting.executeScript({ target, func: installSelectionClipper }).catch(() => {});
  } catch (error) {
    if (version === captureVersion) status("capture-status", errorText(error), "error");
  } finally {
    updateSave();
  }
}

function updateSummaryControls() {
  modelSelect.disabled = !models.size || Boolean(pendingSummary);
  summarize.disabled = !currentPage || !modelSelect.value || Boolean(pendingSummary);
  regenerate.disabled = Boolean(pendingSummary) || !models.has(currentPage?.summary?.model);
}

function selectedOverview(page) {
  return page.showLocal ? null : page.summary;
}

function showOverview(page, rerender = true) {
  const ai = selectedOverview(page);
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
  const retry = element("retry-models");
  retry.hidden = true;
  status("summary-status", "");
  try {
    const available = await readPages("listSummaryModels", {}, "models");
    const { lastSummaryModel } = await chrome.storage.local.get("lastSummaryModel");
    models = new Map(available.map(model => [model.id, model]));
    if (!available.length) throw uiError(msg("modelsUnavailable"));
    modelSelect.replaceChildren(placeholder("chooseModel"),
      ...available.map(model => new Option(model.name, model.id)));
    modelSelect.value = models.has(lastSummaryModel) ? lastSummaryModel : "";
  } catch {
    models.clear();
    modelSelect.replaceChildren(placeholder("modelsUnavailable"));
    modelSelect.value = "";
    retry.hidden = false;
  }
  updateSummaryControls();
}

async function generateSummary(force = false) {
  const page = currentPage;
  if (!page || pendingSummary) return;
  const model = force ? selectedOverview(page)?.model : modelSelect.value;
  if (!models.has(model)) return;
  const summaryLanguage = language;
  if (!force && page.summary?.model === model && page.summary.language === summaryLanguage) {
    page.showLocal = false;
    showOverview(page);
    return;
  }

  const isCurrent = () => currentPage?.url === page.url && currentPage.body === page.body;
  pendingSummary = page;
  status("summary-action-status", "");
  updateSummaryControls();
  status("summary-status", msg("generating", { model: models.get(model).name }));
  try {
    const input = summaryInput(page.body, summaryLanguage);
    const response = await host("summarize", { model, title: page.title, body: input.body, language: summaryLanguage });
    const summary = { ...response, inputTruncated: input.truncated || response.inputTruncated, language: summaryLanguage };
    lastSummary = { url: page.url, body: page.body, summary };
    if (isCurrent()) {
      currentPage.summary = summary;
      currentPage.showLocal = false;
    }
    status("summary-status", "");
  } catch (error) {
    status("summary-status", isCurrent() ? errorText(error) : "", "error");
  } finally {
    pendingSummary = undefined;
    updateSummaryControls();
    if (isCurrent() && currentPage.summary) showOverview(currentPage);
  }
}

async function readPages(action, args, property) {
  const items = [];
  const cursors = new Set();
  let cursor;
  do {
    const page = await host(action, { ...args, paged: true, cursor });
    // Older helpers supply a plain array for their first page.
    items.push(...(Array.isArray(page) ? page : page[property]));
    cursor = page.nextCursor;
    if (cursor && cursors.has(cursor)) throw uiError(msg("paginationFailure"));
    cursors.add(cursor);
  } while (cursor);
  return items;
}

// Use the full directory as the project key so unrelated same-name folders stay separate.
const projectKey = thread => thread.cwd || "no-directory";
const folderName = path => path.split("/").filter(Boolean).at(-1) || path;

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
  retry.hidden = true;
  status("connection", msg("connecting"), "pending");
  status("chat-status", "");
  status("save-status", "");
  project.disabled = true;
  chat.disabled = true;
  searchToggle.disabled = true;
  updateSave();
  try {
    const { lastProject, lastChat } = await chrome.storage.local.get(["lastProject", "lastChat"]);
    const threads = await readPages("listChats", {}, "threads");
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
    updateChats(lastChat);
    project.disabled = !projects.size;
    status("connection", msg("connected"), "success");
    if (!projects.size) status("chat-status", msg("noChats"));
  } catch (error) {
    retry.hidden = false;
    status("connection", msg("connectionUnavailable"), "error");
    status("chat-status", errorText(error), "error");
  }
  if (!element("sources").hidden) loadSources();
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
  const icon = create("span");
  icon.className = "passage-icon";
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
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

function sourcePreview(source, threadId) {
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
      const snapshot = await host("readSnapshot", args);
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
  button.disabled = true;
  status("source-action-status", "");
  try {
    const result = await host("retryAttachment", { threadId, snapshotId: source.snapshotId });
    if (!result.attached) throw uiError(msg("retryLinkFailed"));
    await updateSavedSource(threadId, { ...source, association: "linked" });
    if (chat.value === threadId) status("source-action-status", msg("retryLinkDone"), "success");
  } catch {
    if (chat.value === threadId) status("source-action-status", msg("retryLinkFailed"), "error");
  } finally {
    button.disabled = false;
  }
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
  const arrow = create("span", isExcerpt ? "" : "↗");
  arrow.className = isExcerpt ? "passage-icon source-arrow" : "source-arrow";
  arrow.setAttribute("aria-hidden", "true");
  const meta = create("span");
  meta.className = "source-meta";
  meta.append(kind, domain);
  content.append(title, meta);
  link.append(content, arrow);
  row.append(link);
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
    row.append(relation, sourcePreview(source, threadId));
  }
  return row;
}

function mergeSources(sources) {
  const links = new Map();
  for (const source of sources) {
    try {
      const url = new URL(source.url);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) continue;
      const key = source.kind === "excerpt" && source.snapshotId ? source.snapshotId : url.href;
      const current = links.get(key);
      if (!current || (!current.snapshotId && source.snapshotId) || (!current.title && source.title)) {
        links.set(key, {
          url: source.url, title: typeof source.title === "string" ? source.title : "",
          snapshotId: source.snapshotId ?? current?.snapshotId, kind: source.kind ?? current?.kind,
          savedAs: source.savedAs ?? current?.savedAs, summaryModel: source.summaryModel ?? current?.summaryModel,
          association: source.snapshotId ? source.association ?? "unknown" : current?.association,
        });
      }
    } catch {
      // Older helpers may return non-web attachment records.
    }
  }
  const results = [...links.values()];
  const snapshotURLs = new Set(results.filter(source => source.snapshotId).map(source => new URL(source.url).href));
  return results.filter(source => source.snapshotId || !snapshotURLs.has(new URL(source.url).href));
}

const cacheKey = threadId => "sources:v4:" + threadId;

async function cachedSources(threadId) {
  try {
    const key = cacheKey(threadId);
    const value = (await chrome.storage.session.get(key))[key];
    if (Array.isArray(value)) return value;
  } catch {
    // The panel can still use its memory if session storage is unavailable.
  }
  return sourceCache.get(threadId);
}

async function storeSources(threadId, sources) {
  sourceCache.set(threadId, sources);
  try {
    await chrome.storage.session.set({ [cacheKey(threadId)]: sources });
  } catch {
    // Remove an older stored copy so it cannot hide the most recent in-memory list.
    try {
      await chrome.storage.session.remove(cacheKey(threadId));
    } catch {
      // The in-memory list is still available to this panel.
    }
  }
}

function fetchSources(threadId) {
  if (sourceLoads.has(threadId)) return sourceLoads.get(threadId);
  const request = (async () => {
    const feeds = await Promise.allSettled([
      readPages("listNativeSources", { threadId, linksOnly: true }, "sources"),
      readPages("listSources", { threadId }, "sources"),
      readPages("listProvidedSources", { threadId, batch: true }, "sources"),
    ]);
    const [native, saved, provided] = feeds;
    const linked = new Set((native.value ?? []).map(item => item.linkedSnapshotId).filter(Boolean));
    const snapshots = (saved.value ?? []).map(source => ({
      ...source,
      association: linked.has(source.snapshotId) ? "linked" : native.status === "fulfilled" ? "local" : "unknown",
    }));
    const sources = mergeSources([...(native.value ?? []), ...snapshots, ...(provided.value ?? [])]);
    const incomplete = feeds.some(feed => feed.status === "rejected");
    if (!incomplete) await storeSources(threadId, sources);
    return { sources, incomplete };
  })().finally(() => sourceLoads.delete(threadId));
  sourceLoads.set(threadId, request);
  return request;
}

function applySourceFilter() {
  const query = sourceSearch.value.trim().toLocaleLowerCase();
  const type = sourceTypeFilter.value;
  const filtered = displayedSources.filter(source => {
    if (type && sourceType(source) !== type) return false;
    const domain = new URL(source.url).hostname;
    return !query || (source.title + " " + domain).toLocaleLowerCase().includes(query);
  });
  element("source-tools").hidden = !displayedSources.length;
  exportButton.disabled = exporting || !displayedSources.length || displayedSourceThread !== chat.value;
  element("source-list").replaceChildren(...filtered.map(source => sourceRow(source, displayedSourceThread)));
  status("source-filter-status", query || type
    ? msg(filtered.length ? "sourceFilterCount" : "sourceFilterEmpty", {
      count: filtered.length, total: displayedSources.length,
    }) : "");
}

function renderSources(sources) {
  displayedSources = sources;
  applySourceFilter();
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
      port.postMessage({ action: "exportChatBegin", threadId, chatName });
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
  const key = count === 0 ? "noSources" : count === 1 ? "oneLink" : "linkCount";
  status("source-status", msg(key, { count }));
}

async function loadSources(refresh = false) {
  const version = ++sourceVersion;
  const threadId = chat.value;
  element("source-header").hidden = !threadId;
  element("source-heading").textContent = chat.selectedOptions[0]?.textContent ?? "";
  openChat.disabled = !threadId || chat.disabled || openingChat;
  refreshSources.disabled = !threadId || chat.disabled || refresh || sourceLoads.has(threadId);
  if (displayedSourceThread !== threadId) {
    displayedSourceThread = threadId;
    status("open-chat-status", "");
    status("source-action-status", "");
    sourceSearch.value = "";
    sourceTypeFilter.value = "";
    exportResult = undefined;
    revealButton.hidden = true;
    renderSources([]);
    status("source-status", msg(threadId ? "loadingSources" : "selectDestination"));
  }
  if (!threadId) return;

  const active = () => version === sourceVersion && threadId === chat.value;
  const cached = await cachedSources(threadId);
  if (!active()) return;
  if (cached) {
    renderSources(cached);
    if (!refresh && !sourceLoads.has(threadId)) {
      refreshSources.disabled = chat.disabled;
      showSourceCount(cached.length);
      return;
    }
  }

  refreshSources.disabled = true;
  status("source-status", msg(cached ? "refreshingSources" : "loadingSources"));
  const { sources, incomplete } = await fetchSources(threadId);
  if (!active()) return;
  refreshSources.disabled = chat.disabled;
  if (incomplete) {
    renderSources(cached ? mergeSources([...sources, ...cached]) : sources);
    status("source-status", msg(cached ? "sourceRefreshError" : "someSources"), "error");
  } else {
    renderSources(sources);
    showSourceCount(sources.length);
  }
}

async function updateSavedSource(threadId, source) {
  // Let an already-started read finish so it cannot overwrite the saved link.
  await sourceLoads.get(threadId);
  const cached = await cachedSources(threadId);
  if (cached) await storeSources(threadId, mergeSources([source, ...cached]));
  if (threadId === chat.value && !element("sources").hidden) await loadSources();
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
  if (!currentPage || !chat.value || chat.disabled || saving) return;
  const version = captureVersion;
  const threadId = chat.value;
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
      summaryModel: summary?.model, summaryTruncated: Boolean(summary && (truncated || summary.inputTruncated)),
    });
    if (version === captureVersion && threadId === chat.value) {
      if (result.attached) {
        status(feedback, msg(summaryOnly ? "savedSummaryTo" : "savedPageTo", {
          chat: destinationName, summary: msg(summary ? "aiSummaryType" : "localSummaryType"),
        }), "success");
      } else {
        status(feedback, msg(result.attached === false ? "attachRetry" : "attachUpgrade"), "error");
      }
    }
    await updateSavedSource(threadId, {
      url, title, snapshotId: result.snapshotId, savedAs, summaryModel: summary?.model,
      association: result.attached === true ? "linked" : result.attached === false ? "local" : "unknown",
    });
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
  const threadId = chat.value;
  if (!excerpt || !threadId || chat.disabled || saving) return;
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
    await updateSavedSource(threadId, {
      url: excerpt.url, title: excerpt.title, snapshotId: result.snapshotId, kind: "excerpt",
      association: result.attached === true ? "linked" : result.attached === false ? "local" : "unknown",
    });
  } catch (error) {
    if (draftExcerpt === excerpt && chat.value === threadId) status("summary-action-status", errorText(error), "error");
  } finally {
    saving = false;
    updateSave();
  }
}

async function openSelectedChat() {
  const threadId = chat.value;
  if (!threadId || chat.disabled || openingChat) return;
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

function showSources(active) {
  element("overview").hidden = active;
  element("sources").hidden = !active;
  element("overview-tab").setAttribute("aria-pressed", String(!active));
  element("sources-tab").setAttribute("aria-pressed", String(active));
  if (active) loadSources();
}

function applyLanguage() {
  localizeDocument(language);
  for (const [id, message] of statuses) element(id).textContent = translate(message, language);
  if (!element("source-header").hidden) {
    element("source-heading").textContent = chat.selectedOptions[0]?.textContent ?? "";
  }
  if (currentPage) showOverview(currentPage, false);
  updateSave();
}

element("settings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage().catch(() => status("chat-status", msg("settingsOpenError"), "error"));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.interfaceLanguage) {
    language = normalizeLanguage(changes.interfaceLanguage.newValue);
    applyLanguage();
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
});
element("retry-models").addEventListener("click", loadModels);
project.addEventListener("change", () => {
  toggleSearch(false, "");
  chrome.storage.local.set({ lastProject: project.value, lastChat: "" }).catch(() => {});
  status("save-status", "");
  status("summary-action-status", "");
  if (!element("sources").hidden) loadSources();
});
chat.addEventListener("change", () => {
  const focusCompact = Boolean(chat.value) && document.activeElement === chat;
  if (chat.value) editingDestination = false;
  chrome.storage.local.set({ lastProject: project.value, lastChat: chat.value }).catch(() => {});
  status("save-status", "");
  status("summary-action-status", "");
  updateSave();
  if (focusCompact) element("change-destination").focus();
  if (!element("sources").hidden) loadSources();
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
const preferences = await chrome.storage.local.get("interfaceLanguage").catch(() => ({}));
language = normalizeLanguage(preferences.interfaceLanguage);
applyLanguage();
capture();
loadChats();
loadModels();
