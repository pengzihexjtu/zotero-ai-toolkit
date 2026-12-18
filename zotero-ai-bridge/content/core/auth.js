/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.AIBridgeModules = root.AIBridgeModules || {});
  const PREF_PREFIX = "extensions.aibridge.";

  const auditLog = [];

  function getPref(key, fallback) {
    try {
      const val = Zotero.Prefs.get(PREF_PREFIX + key, true);
      return val === undefined ? fallback : val;
    } catch (_e) {
      return fallback;
    }
  }

  function setPref(key, value) {
    Zotero.Prefs.set(PREF_PREFIX + key, value, true);
  }

  function generateToken() {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "zai_";
    for (let i = 0; i < 36; i++) {
      out += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return out;
  }

  function getConfig() {
    let token = String(getPref("authToken", "") || "");
    const requireAuth = Boolean(getPref("requireAuth", false));
    if (requireAuth && !token) {
      token = generateToken();
      setPref("authToken", token);
    }
    return {
      enabled: Boolean(getPref("enabled", true)),
      allowRead: Boolean(getPref("allowRead", true)),
      allowWrite: Boolean(getPref("allowWrite", true)),
      allowDelete: Boolean(getPref("allowDelete", true)),
      requireAuth,
      authToken: token,
      maxAuditEntries: Math.max(20, Number(getPref("maxAuditEntries", 200)) || 200)
    };
  }

  function getServerPort() {
    try {
      if (Zotero.Server && Zotero.Server.port) {
        return Zotero.Server.port;
      }
      const prefPort = Zotero.Prefs.get("httpServer.port");
      if (prefPort) return Number(prefPort);
    } catch (_e) {
      // ignore
    }
    return 23119;
  }

  function getBaseUrl() {
    return `http://127.0.0.1:${getServerPort()}/zotero-ai`;
  }

  function getHeaderCaseInsensitive(headers, name) {
    if (!headers || typeof headers !== "object") return "";
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (String(k).toLowerCase() === target) {
        return Array.isArray(v) ? String(v[0] || "") : String(v || "");
      }
    }
    return "";
  }

  function extractTokenFromRequest(request) {
    const headers = (request && request.headers) || {};
    const authHeader = getHeaderCaseInsensitive(headers, "authorization").trim();
    if (/^Bearer\s+/i.test(authHeader)) {
      return authHeader.replace(/^Bearer\s+/i, "").trim();
    }
    const customHeader = getHeaderCaseInsensitive(headers, "x-zotero-ai-token").trim();
    if (customHeader) {
      return customHeader;
    }
    if (request && request.query && typeof request.query === "object" && request.query.token) {
      return String(request.query.token).trim();
    }
    return "";
  }

  function verifyRequest(request) {
    const cfg = getConfig();
    if (!cfg.enabled) {
      return { ok: false, status: 503, error: "Zotero AI Bridge 服务已在插件设置中暂停" };
    }
    if (!cfg.requireAuth) {
      return { ok: true, config: cfg };
    }
    const provided = extractTokenFromRequest(request);
    if (!provided || provided !== cfg.authToken) {
      return {
        ok: false,
        status: 401,
        error: "鉴权失败：请在请求头提供 Authorization: Bearer <token> 或 X-Zotero-AI-Token"
      };
    }
    return { ok: true, config: cfg };
  }

  function checkPermission(level) {
    const cfg = getConfig();
    if (!cfg.enabled) {
      return { allowed: false, reason: "AI Bridge 服务已停用" };
    }
    if (level === "read" && !cfg.allowRead) {
      return { allowed: false, reason: "当前设置已禁止 AI 读取权限（allowRead=false）" };
    }
    if (level === "write" && !cfg.allowWrite) {
      return { allowed: false, reason: "当前设置已禁止 AI 写入/控制权限（allowWrite=false）" };
    }
    if (level === "delete" && !cfg.allowDelete) {
      return { allowed: false, reason: "当前设置已开启删除保护（allowDelete=false）" };
    }
    return { allowed: true };
  }

  function recordAudit(entry) {
    const cfg = getConfig();
    const record = Object.assign(
      {
        timestamp: new Date().toISOString(),
        tool: "",
        permission: "read",
        ok: true,
        durationMs: 0,
        summary: ""
      },
      entry
    );
    auditLog.unshift(record);
    if (auditLog.length > cfg.maxAuditEntries) {
      auditLog.length = cfg.maxAuditEntries;
    }
  }

  function getAuditLog(limit) {
    const max = Math.max(1, Number(limit) || 50);
    return auditLog.slice(0, max);
  }

  function clearAuditLog() {
    auditLog.length = 0;
  }

  ns.Auth = {
    PREF_PREFIX,
    getPref,
    setPref,
    generateToken,
    getConfig,
    getServerPort,
    getBaseUrl,
    verifyRequest,
    checkPermission,
    recordAudit,
    getAuditLog,
    clearAuditLog
  };
})(this);
