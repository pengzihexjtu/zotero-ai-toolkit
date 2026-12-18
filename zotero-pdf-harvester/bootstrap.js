/* global Zotero, Services */

var pluginID = "pdf-harvester@local.zotero";
var pluginRootURI = "";
var pluginScope = null;
var notifierID = null;
var prefPaneID = null;

var MENU_IDS = [
  "pdf-harvester-item-sep",
  "pdf-harvester-item-fetch",
  "pdf-harvester-item-force-fetch",
  "pdf-harvester-item-probe",
  "pdf-harvester-collection-sep",
  "pdf-harvester-collection-fetch",
  "pdf-harvester-tools-settings"
];

function log(msg) {
  if (typeof Zotero !== "undefined" && Zotero.debug) {
    Zotero.debug(`[PDFHarvester] ${msg}`);
  }
}

function getSelectedRegularItems(win) {
  const zp = win && win.ZoteroPane ? win.ZoteroPane : Zotero.getActiveZoteroPane();
  if (!zp) return [];
  const items = zp.getSelectedItems() || [];
  return items.filter((it) => it && it.isRegularItem && it.isRegularItem());
}

function openPluginSettings() {
  try {
    const win = Zotero.getMainWindow();
    if (win && win.ZoteroPane && typeof win.ZoteroPane.openPreferences === "function") {
      win.ZoteroPane.openPreferences(prefPaneID || pluginID);
      return;
    }
    if (typeof Zotero.Utilities !== "undefined" && Zotero.Utilities.Internal && Zotero.Utilities.Internal.openPreferences) {
      Zotero.Utilities.Internal.openPreferences(prefPaneID || pluginID);
    }
  } catch (e) {
    log(`Failed to open preferences: ${e}`);
  }
}

async function handleProbeSelected(win) {
  const items = getSelectedRegularItems(win);
  if (items.length === 0) return;
  const item = items[0];
  const harvester = pluginScope.PDFHarvesterModules.Harvester;

  let progressWin = null;
  try {
    progressWin = new Zotero.ProgressWindow({ closeOnClick: true });
    progressWin.changeHeadline("PDF Harvester：正在探测可用渠道...");
    progressWin.show();
  } catch (_e) {
    progressWin = null;
  }

  try {
    const result = await harvester.probeForItem(item);
    if (progressWin) progressWin.close();

    const lines = [
      `文献：${result.metadata.title || item.key}`,
      `DOI：${result.metadata.doi || "无"} | arXiv：${result.metadata.arxiv || "无"} | PMID：${result.metadata.pmid || "无"}`,
      `共探测到 ${result.candidateCount} 个候选链接：`,
      ""
    ];
    if (result.candidates.length === 0) {
      lines.push("（未从已启用渠道探测到候选链接，可在设置中检查或添加自定义解析源）");
    } else {
      result.candidates.slice(0, 12).forEach((c, idx) => {
        lines.push(`${idx + 1}. [${c.source}] ${c.url}`);
      });
    }
    Services.prompt.alert(win || null, "PDF Harvester 渠道探测结果", lines.join("\n"));
  } catch (e) {
    if (progressWin) progressWin.close();
    Services.prompt.alert(win || null, "PDF Harvester 探测失败", String(e));
  }
}

async function handleFetchCollection(win) {
  const zp = win && win.ZoteroPane ? win.ZoteroPane : Zotero.getActiveZoteroPane();
  if (!zp) return;
  const collection = zp.getSelectedCollection();
  if (!collection) return;
  const items = collection.getChildItems() || [];
  const harvester = pluginScope.PDFHarvesterModules.Harvester;
  await harvester.fetchForItems(items, { force: false, showProgress: true });
}

function createXulEl(doc, tag, attrs) {
  const el = doc.createXULElement ? doc.createXULElement(tag) : doc.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
  }
  return el;
}

function injectMenusIntoWindow(win) {
  if (!win || !win.document) return;
  const doc = win.document;

  // Avoid duplicate injection
  if (doc.getElementById("pdf-harvester-item-fetch")) return;

  try {
    if (win.MozXULElement && typeof win.MozXULElement.insertFTLIfNeeded === "function") {
      win.MozXULElement.insertFTLIfNeeded("pdf-harvester.ftl");
    }
  } catch (_e) {
    // ignore
  }

  // 1. Item context menu
  const itemMenu = doc.getElementById("zotero-itemmenu");
  if (itemMenu) {
    const sep = createXulEl(doc, "menuseparator", { id: "pdf-harvester-item-sep" });
    const fetchItem = createXulEl(doc, "menuitem", {
      id: "pdf-harvester-item-fetch",
      label: "获取全文 PDF（多渠道）"
    });
    fetchItem.addEventListener("command", () => {
      const items = getSelectedRegularItems(win);
      pluginScope.PDFHarvesterModules.Harvester.fetchForItems(items, { force: false, showProgress: true });
    });

    const forceFetchItem = createXulEl(doc, "menuitem", {
      id: "pdf-harvester-item-force-fetch",
      label: "强制重新获取全文 PDF"
    });
    forceFetchItem.addEventListener("command", () => {
      const items = getSelectedRegularItems(win);
      pluginScope.PDFHarvesterModules.Harvester.fetchForItems(items, { force: true, showProgress: true });
    });

    const probeItem = createXulEl(doc, "menuitem", {
      id: "pdf-harvester-item-probe",
      label: "探测可用 PDF 渠道（不下载）"
    });
    probeItem.addEventListener("command", () => {
      handleProbeSelected(win);
    });

    itemMenu.appendChild(sep);
    itemMenu.appendChild(fetchItem);
    itemMenu.appendChild(forceFetchItem);
    itemMenu.appendChild(probeItem);
  }

  // 2. Collection context menu
  const collectionMenu = doc.getElementById("zotero-collectionmenu");
  if (collectionMenu) {
    const colSep = createXulEl(doc, "menuseparator", { id: "pdf-harvester-collection-sep" });
    const colFetch = createXulEl(doc, "menuitem", {
      id: "pdf-harvester-collection-fetch",
      label: "批量获取本分类缺失的全文 PDF"
    });
    colFetch.addEventListener("command", () => {
      handleFetchCollection(win);
    });
    collectionMenu.appendChild(colSep);
    collectionMenu.appendChild(colFetch);
  }

  // 3. Tools menu
  const toolsPopup = doc.getElementById("menu_ToolsPopup");
  if (toolsPopup) {
    const settingsItem = createXulEl(doc, "menuitem", {
      id: "pdf-harvester-tools-settings",
      label: "PDF Harvester 设置..."
    });
    settingsItem.addEventListener("command", () => {
      openPluginSettings();
    });
    toolsPopup.appendChild(settingsItem);
  }
}

function removeMenusFromWindow(win) {
  if (!win || !win.document) return;
  const doc = win.document;
  for (const id of MENU_IDS) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }
}

function registerAutoFetchObserver() {
  const pendingTimerMap = new Set();
  const observer = {
    notify(event, type, ids) {
      if (type !== "item" || event !== "add" || !Array.isArray(ids) || ids.length === 0) {
        return;
      }
      const harvester = pluginScope.PDFHarvesterModules.Harvester;
      const config = harvester.getConfig();
      if (!config.autoFetchOnAdd) return;

      // Delay briefly so browser connector / identifier translator finishes attaching metadata or native PDF
      const timer = Zotero.getMainWindow() ? Zotero.getMainWindow().setTimeout : null;
      const run = async () => {
        try {
          const items = await Zotero.Items.getAsync(ids);
          const regular = items.filter((it) => it && it.isRegularItem && it.isRegularItem());
          if (regular.length > 0) {
            await harvester.fetchForItems(regular, { force: false, showProgress: true });
          }
        } catch (e) {
          log(`Auto-fetch observer error: ${e}`);
        }
      };

      if (typeof timer === "function") {
        const handle = timer(() => {
          pendingTimerMap.delete(handle);
          run();
        }, 3500);
        pendingTimerMap.add(handle);
      } else {
        run();
      }
    }
  };
  notifierID = Zotero.Notifier.registerObserver(observer, ["item"], "pdf-harvester-auto");
}

function install(_data, _reason) {
  // No-op
}

async function startup({ id, version, rootURI }, _reason) {
  pluginID = id || pluginID;
  pluginRootURI = rootURI;

  if (typeof Zotero === "undefined") {
    return;
  }
  await Zotero.initializationPromise;

  // Load modular scripts into an isolated scope object (with safe fallbacks from main window)
  const mainWin = Zotero.getMainWindow();
  pluginScope = {
    Zotero,
    Services,
    IOUtils: typeof IOUtils !== "undefined" ? IOUtils : mainWin && mainWin.IOUtils,
    PathUtils: typeof PathUtils !== "undefined" ? PathUtils : mainWin && mainWin.PathUtils,
    TextDecoder: typeof TextDecoder !== "undefined" ? TextDecoder : mainWin && mainWin.TextDecoder,
    URL: typeof URL !== "undefined" ? URL : mainWin && mainWin.URL,
    setTimeout: typeof setTimeout !== "undefined" ? setTimeout : mainWin && mainWin.setTimeout.bind(mainWin),
    PDFHarvesterModules: {}
  };

  Services.scriptloader.loadSubScript(rootURI + "content/core/metadata.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/pdf-validator.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/resolvers.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/harvester.js", pluginScope);

  const harvester = pluginScope.PDFHarvesterModules.Harvester;
  const resolvers = pluginScope.PDFHarvesterModules.Resolvers;

  // Expose public API on Zotero namespace so Zotero AI Bridge (Plugin 2) can directly invoke multi-source PDF harvesting
  Zotero.PDFHarvester = {
    version: version || "1.0.0",
    getConfig: () => harvester.getConfig(),
    listResolvers: () => Object.values(resolvers.BUILTIN_RESOLVERS).map((r) => ({ id: r.id, name: r.name })),
    fetchForItem: (item, options) => harvester.fetchForItem(item, options),
    fetchForItems: (items, options) => harvester.fetchForItems(items, options),
    probeForItem: (item, sources) => harvester.probeForItem(item, sources)
  };

  // Register Preferences Pane
  try {
    prefPaneID = await Zotero.PreferencePanes.register({
      pluginID,
      src: rootURI + "content/prefs/prefs.xhtml",
      scripts: [rootURI + "content/prefs/prefs.js"],
      label: "PDF Harvester",
      image: rootURI + "icons/icon.svg"
    });
  } catch (e) {
    log(`PreferencePanes.register warning: ${e}`);
  }

  // Inject into already open windows
  for (const win of Zotero.getMainWindows()) {
    injectMenusIntoWindow(win);
  }

  registerAutoFetchObserver();
  log(`Started v${version}`);
}

function onMainWindowLoad({ window }) {
  if (pluginScope) {
    injectMenusIntoWindow(window);
  }
}

function onMainWindowUnload({ window }) {
  removeMenusFromWindow(window);
}

function shutdown(_data, _reason) {
  if (notifierID && typeof Zotero !== "undefined" && Zotero.Notifier) {
    try {
      Zotero.Notifier.unregisterObserver(notifierID);
    } catch (_e) {
      // ignore
    }
    notifierID = null;
  }

  if (prefPaneID && typeof Zotero !== "undefined" && Zotero.PreferencePanes && Zotero.PreferencePanes.unregister) {
    try {
      Zotero.PreferencePanes.unregister(prefPaneID);
    } catch (_e) {
      // ignore
    }
    prefPaneID = null;
  }

  if (typeof Zotero !== "undefined") {
    for (const win of Zotero.getMainWindows()) {
      removeMenusFromWindow(win);
    }
    if (Zotero.PDFHarvester) {
      delete Zotero.PDFHarvester;
    }
  }

  pluginScope = null;
  log("Shutdown complete");
}

function uninstall(_data, _reason) {
  // No-op
}
