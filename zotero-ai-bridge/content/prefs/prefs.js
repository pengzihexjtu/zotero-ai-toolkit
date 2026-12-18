/* global Zotero, document, navigator */
(function () {
  "use strict";

  const PREF_PREFIX = "extensions.aibridge.";

  function getPref(key, fallback) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      return val === undefined ? fallback : val;
    } catch (_e) {
      return fallback;
    }
  }

  function setPref(key, val) {
    Zotero.Prefs.set(PREF_PREFIX + key, val, true);
  }

  function setStatus(msg, isError) {
    const el = document.getElementById("ab-status");
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? "#dc2626" : "#16a34a";
  }

  function copyToClipboard(text) {
    try {
      if (Zotero.Utilities && Zotero.Utilities.Internal && Zotero.Utilities.Internal.copyTextToClipboard) {
        Zotero.Utilities.Internal.copyTextToClipboard(text);
        return true;
      }
      const clipboardHelper = Components.classes["@mozilla.org/widget/clipboardhelper;1"].getService(
        Components.interfaces.nsIClipboardHelper
      );
      clipboardHelper.copyString(text);
      return true;
    } catch (_e) {
      try {
        navigator.clipboard.writeText(text);
        return true;
      } catch (_e2) {
        return false;
      }
    }
  }

  function generateToken() {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "zai_";
    for (let i = 0; i < 36; i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function getBaseUrl() {
    if (Zotero.AIBridge && typeof Zotero.AIBridge.getBaseUrl === "function") {
      return Zotero.AIBridge.getBaseUrl();
    }
    const port = (Zotero.Server && Zotero.Server.port) || 23119;
    return `http://127.0.0.1:${port}/zotero-ai`;
  }

  function refreshAuditLog() {
    const logEl = document.getElementById("ab-audit-log");
    if (!logEl) return;
    const entries =
      Zotero.AIBridge && typeof Zotero.AIBridge.getAuditLog === "function"
        ? Zotero.AIBridge.getAuditLog(50)
        : [];
    if (!entries || entries.length === 0) {
      logEl.textContent = "暂无调用记录。";
      return;
    }
    logEl.textContent = entries
      .map(
        (e) =>
          `[${e.timestamp}] ${e.ok ? "OK" : "ERR"} (${e.permission}, ${e.durationMs}ms) ${e.tool} -> ${e.summary}`
      )
      .join("\n");
  }

  function loadValues() {
    const enabledEl = document.getElementById("ab-enabled");
    if (!enabledEl) return false;

    const baseUrl = getBaseUrl();
    document.getElementById("ab-mcp-url").value = `${baseUrl}/mcp`;
    document.getElementById("ab-rest-url").value = `${baseUrl}/api/call`;

    const enabled = Boolean(getPref("enabled", true));
    const badge = document.getElementById("ab-health-badge");
    badge.textContent = enabled ? "运行中" : "已暂停";
    badge.style.color = enabled ? "#16a34a" : "#d97706";

    const harvesterBadge = document.getElementById("ab-harvester-badge");
    harvesterBadge.textContent = Zotero.PDFHarvester
      ? `已联动 PDF Harvester v${Zotero.PDFHarvester.version}`
      : "未检测到 PDF Harvester（将使用内置基础 OA 兜底）";

    enabledEl.checked = enabled;
    document.getElementById("ab-allowRead").checked = Boolean(getPref("allowRead", true));
    document.getElementById("ab-allowWrite").checked = Boolean(getPref("allowWrite", true));
    document.getElementById("ab-allowDelete").checked = Boolean(getPref("allowDelete", true));
    document.getElementById("ab-requireAuth").checked = Boolean(getPref("requireAuth", false));
    document.getElementById("ab-authToken").value = String(getPref("authToken", "") || "");

    refreshAuditLog();
    return true;
  }

  function saveValues() {
    const requireAuth = Boolean(document.getElementById("ab-requireAuth").checked);
    let token = document.getElementById("ab-authToken").value.trim();
    if (requireAuth && !token) {
      token = generateToken();
      document.getElementById("ab-authToken").value = token;
    }
    setPref("enabled", Boolean(document.getElementById("ab-enabled").checked));
    setPref("allowRead", Boolean(document.getElementById("ab-allowRead").checked));
    setPref("allowWrite", Boolean(document.getElementById("ab-allowWrite").checked));
    setPref("allowDelete", Boolean(document.getElementById("ab-allowDelete").checked));
    setPref("requireAuth", requireAuth);
    setPref("authToken", token);

    loadValues();
    setStatus("权限与安全设置已保存并立即生效！", false);
  }

  function bindEvents() {
    const saveBtn = document.getElementById("ab-btn-save");
    if (!saveBtn || saveBtn.dataset.bound === "1") return;
    saveBtn.dataset.bound = "1";

    saveBtn.addEventListener("click", saveValues);

    document.getElementById("ab-btn-copy-mcp").addEventListener("click", () => {
      const url = document.getElementById("ab-mcp-url").value;
      copyToClipboard(url);
      setStatus(`已复制 MCP 地址：${url}`, false);
    });

    document.getElementById("ab-btn-copy-config").addEventListener("click", () => {
      const url = document.getElementById("ab-mcp-url").value;
      const requireAuth = document.getElementById("ab-requireAuth").checked;
      const token = document.getElementById("ab-authToken").value.trim();
      const serverCfg = { url };
      if (requireAuth && token) {
        serverCfg.headers = { Authorization: `Bearer ${token}` };
      }
      const snippet = JSON.stringify({ mcpServers: { zotero: serverCfg } }, null, 2);
      copyToClipboard(snippet);
      setStatus("已复制标准 MCP 客户端配置 JSON！", false);
    });

    document.getElementById("ab-btn-gen-token").addEventListener("click", () => {
      document.getElementById("ab-authToken").value = generateToken();
      setStatus("已生成新 Token，请点击“保存权限设置”生效。", false);
    });

    document.getElementById("ab-btn-refresh-log").addEventListener("click", refreshAuditLog);
    document.getElementById("ab-btn-clear-log").addEventListener("click", () => {
      if (Zotero.AIBridge && typeof Zotero.AIBridge.clearAuditLog === "function") {
        Zotero.AIBridge.clearAuditLog();
      }
      refreshAuditLog();
      setStatus("审计日志已清空。", false);
    });
  }

  function init() {
    if (loadValues()) {
      bindEvents();
    } else {
      setTimeout(() => {
        if (loadValues()) bindEvents();
      }, 150);
    }
  }

  if (document.readyState === "complete" || document.readyState === "interactive") {
    init();
  } else {
    document.addEventListener("DOMContentLoaded", init);
  }
})();
