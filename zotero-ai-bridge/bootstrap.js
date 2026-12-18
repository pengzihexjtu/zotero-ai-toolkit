/* global Zotero, Services */

var pluginID = "ai-bridge@local.zotero";
var pluginScope = null;
var prefPaneID = null;

var MENU_IDS = [
  "ai-bridge-tools-sep",
  "ai-bridge-tools-settings",
  "ai-bridge-tools-copy-mcp"
];

function log(msg) {
  if (typeof Zotero !== "undefined" && Zotero.debug) {
    Zotero.debug(`[AIBridge] ${msg}`);
  }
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

function copyMcpUrl(win) {
  const url = `${pluginScope.AIBridgeModules.Auth.getBaseUrl()}/mcp`;
  try {
    if (Zotero.Utilities && Zotero.Utilities.Internal && Zotero.Utilities.Internal.copyTextToClipboard) {
      Zotero.Utilities.Internal.copyTextToClipboard(url);
    }
  } catch (_e) {
    // ignore
  }
  try {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline("Zotero AI Bridge");
    new pw.ItemProgress("chrome://zotero/skin/tick.png", `已复制 MCP 地址：${url}`);
    pw.show();
    pw.startCloseTimer(3500);
  } catch (_e) {
    Services.prompt.alert(win || null, "Zotero AI Bridge", `MCP 端点地址：\n${url}`);
  }
}

function injectMenusIntoWindow(win) {
  if (!win || !win.document) return;
  const doc = win.document;
  if (doc.getElementById("ai-bridge-tools-settings")) return;

  try {
    if (win.MozXULElement && typeof win.MozXULElement.insertFTLIfNeeded === "function") {
      win.MozXULElement.insertFTLIfNeeded("ai-bridge.ftl");
    }
  } catch (_e) {
    // ignore
  }

  const toolsPopup = doc.getElementById("menu_ToolsPopup");
  if (toolsPopup) {
    const sep = createXulEl(doc, "menuseparator", { id: "ai-bridge-tools-sep" });
    const settingsItem = createXulEl(doc, "menuitem", {
      id: "ai-bridge-tools-settings",
      label: "Zotero AI Bridge 设置与权限控制..."
    });
    settingsItem.addEventListener("command", () => openPluginSettings());

    const copyItem = createXulEl(doc, "menuitem", {
      id: "ai-bridge-tools-copy-mcp",
      label: "复制 Zotero AI MCP 地址"
    });
    copyItem.addEventListener("command", () => copyMcpUrl(win));

    toolsPopup.appendChild(sep);
    toolsPopup.appendChild(settingsItem);
    toolsPopup.appendChild(copyItem);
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

function install(_data, _reason) {
  // No-op
}

async function startup({ id, version, rootURI }, _reason) {
  pluginID = id || pluginID;

  if (typeof Zotero === "undefined") {
    return;
  }
  await Zotero.initializationPromise;

  const mainWin = Zotero.getMainWindow();
  pluginScope = {
    Zotero,
    Services,
    IOUtils: typeof IOUtils !== "undefined" ? IOUtils : mainWin && mainWin.IOUtils,
    PathUtils: typeof PathUtils !== "undefined" ? PathUtils : mainWin && mainWin.PathUtils,
    TextDecoder: typeof TextDecoder !== "undefined" ? TextDecoder : mainWin && mainWin.TextDecoder,
    URL: typeof URL !== "undefined" ? URL : mainWin && mainWin.URL,
    AIBridgeModules: {}
  };

  Services.scriptloader.loadSubScript(rootURI + "content/core/auth.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/zotero-ops.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/mcp-server.js", pluginScope);
  Services.scriptloader.loadSubScript(rootURI + "content/core/http-router.js", pluginScope);

  const mods = pluginScope.AIBridgeModules;
  mods.HttpRouter.registerAll();

  Zotero.AIBridge = {
    version: version || "1.0.0",
    getBaseUrl: () => mods.Auth.getBaseUrl(),
    getConfig: () => mods.Auth.getConfig(),
    getAuditLog: (limit) => mods.Auth.getAuditLog(limit),
    clearAuditLog: () => mods.Auth.clearAuditLog(),
    listTools: () => mods.Ops.listToolDefinitions(),
    executeTool: (name, args) => mods.Ops.executeTool(name, args)
  };

  try {
    prefPaneID = await Zotero.PreferencePanes.register({
      pluginID,
      src: rootURI + "content/prefs/prefs.xhtml",
      scripts: [rootURI + "content/prefs/prefs.js"],
      label: "AI Bridge",
      image: rootURI + "icons/icon.svg"
    });
  } catch (e) {
    log(`PreferencePanes.register warning: ${e}`);
  }

  for (const win of Zotero.getMainWindows()) {
    injectMenusIntoWindow(win);
  }

  log(`Started v${version} at ${mods.Auth.getBaseUrl()}/mcp`);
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
  if (pluginScope && pluginScope.AIBridgeModules && pluginScope.AIBridgeModules.HttpRouter) {
    pluginScope.AIBridgeModules.HttpRouter.unregisterAll();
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
    if (Zotero.AIBridge) {
      delete Zotero.AIBridge;
    }
  }

  pluginScope = null;
  log("Shutdown complete");
}

function uninstall(_data, _reason) {
  // No-op
}
