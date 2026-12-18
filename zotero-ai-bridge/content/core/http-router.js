/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.AIBridgeModules = root.AIBridgeModules || {});

  const REGISTERED_PATHS = [
    "/zotero-ai/health",
    "/zotero-ai/mcp",
    "/zotero-ai/openapi.json",
    "/zotero-ai/api/tools",
    "/zotero-ai/api/call",
    "/zotero-ai/api/batch"
  ];

  function jsonResponse(status, obj) {
    return [status, "application/json; charset=utf-8", JSON.stringify(obj)];
  }

  function parseBody(request) {
    if (!request) return null;
    const raw = request.data;
    if (raw === undefined || raw === null || raw === "") return null;
    if (typeof raw === "object") return raw;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw);
      } catch (_e) {
        throw new Error("请求体不是合法的 JSON 格式");
      }
    }
    return null;
  }

  function registerEndpoint(path, methods, handler) {
    const Endpoint = function () {};
    Endpoint.prototype = {
      supportedMethods: methods,
      supportedDataTypes: ["application/json", "text/plain", "*/*"],
      permitBookmarklet: false,
      init: async function (request) {
        try {
          if (request && request.method === "OPTIONS") {
            return [204, "text/plain", ""];
          }
          return await handler(request);
        } catch (err) {
          Zotero.debug(`[AIBridge][HTTP] Error on ${path}: ${err}`);
          return jsonResponse(500, { ok: false, error: String(err.message || err) });
        }
      }
    };
    Zotero.Server.Endpoints[path] = Endpoint;
  }

  function buildOpenApiSpec() {
    const baseUrl = ns.Auth.getBaseUrl();
    const tools = ns.Ops.listToolDefinitions();
    return {
      openapi: "3.0.3",
      info: {
        title: "Zotero AI Bridge API",
        version: "1.1.0",
        description: "Local HTTP REST & MCP API giving AI agents full read/write/control access to Zotero."
      },
      servers: [{ url: baseUrl }],
      paths: {
        "/health": {
          get: { summary: "Health check and plugin status" }
        },
        "/mcp": {
          post: { summary: "Streamable HTTP MCP JSON-RPC 2.0 endpoint" }
        },
        "/api/tools": {
          get: { summary: "List all available Zotero control tools and JSON schemas" }
        },
        "/api/call": {
          post: {
            summary: "Invoke a single Zotero control tool",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["tool"],
                    properties: {
                      tool: { type: "string", enum: tools.map((t) => t.name) },
                      arguments: { type: "object" }
                    }
                  }
                }
              }
            }
          }
        },
        "/api/batch": {
          post: {
            summary: "Invoke multiple Zotero control tools sequentially",
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["calls"],
                    properties: {
                      stopOnError: { type: "boolean", default: true },
                      calls: {
                        type: "array",
                        items: {
                          type: "object",
                          required: ["tool"],
                          properties: {
                            tool: { type: "string" },
                            arguments: { type: "object" }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    };
  }

  function registerAll() {
    // 1. Health endpoint (public on localhost)
    registerEndpoint("/zotero-ai/health", ["GET", "OPTIONS"], async () => {
      const cfg = ns.Auth.getConfig();
      return jsonResponse(200, {
        ok: true,
        service: "zotero-ai-bridge",
        version: "1.1.0",
        zoteroVersion: Zotero.version,
        enabled: cfg.enabled,
        requireAuth: cfg.requireAuth,
        permissions: {
          read: cfg.allowRead,
          write: cfg.allowWrite,
          delete: cfg.allowDelete
        },
        pdfHarvesterLinked: Boolean(Zotero.PDFHarvester),
        mcpEndpoint: `${ns.Auth.getBaseUrl()}/mcp`,
        restCallEndpoint: `${ns.Auth.getBaseUrl()}/api/call`,
        toolCount: ns.Ops.TOOLS.length
      });
    });

    // 2. OpenAPI schema
    registerEndpoint("/zotero-ai/openapi.json", ["GET", "OPTIONS"], async () => {
      return jsonResponse(200, buildOpenApiSpec());
    });

    // 3. Streamable HTTP MCP Endpoint (JSON-RPC 2.0)
    registerEndpoint("/zotero-ai/mcp", ["POST", "GET", "OPTIONS"], async (request) => {
      const auth = ns.Auth.verifyRequest(request);
      if (!auth.ok) {
        return jsonResponse(auth.status, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: auth.error }
        });
      }

      if (request && request.method === "GET") {
        return jsonResponse(200, {
          protocol: "Model Context Protocol (Streamable HTTP JSON-RPC 2.0)",
          endpoint: `${ns.Auth.getBaseUrl()}/mcp`,
          usage: "Send HTTP POST with Content-Type: application/json and a JSON-RPC 2.0 body.",
          serverInfo: ns.McpServer.SERVER_INFO
        });
      }

      let payload;
      try {
        payload = parseBody(request);
      } catch (e) {
        return jsonResponse(400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: e.message }
        });
      }

      if (!payload) {
        return jsonResponse(400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Empty JSON-RPC payload" }
        });
      }

      const rpcRes = await ns.McpServer.handleRpcPayload(payload);
      if (rpcRes.body === null) {
        return [202, "text/plain; charset=utf-8", ""];
      }
      return jsonResponse(rpcRes.statusCode, rpcRes.body);
    });

    // 4. REST: List tools
    registerEndpoint("/zotero-ai/api/tools", ["GET", "OPTIONS"], async (request) => {
      const auth = ns.Auth.verifyRequest(request);
      if (!auth.ok) return jsonResponse(auth.status, { ok: false, error: auth.error });
      const tools = ns.Ops.listToolDefinitions();
      return jsonResponse(200, { ok: true, count: tools.length, tools });
    });

    // 5. REST: Single tool call
    registerEndpoint("/zotero-ai/api/call", ["POST", "OPTIONS"], async (request) => {
      const auth = ns.Auth.verifyRequest(request);
      if (!auth.ok) return jsonResponse(auth.status, { ok: false, error: auth.error });

      let body;
      try {
        body = parseBody(request);
      } catch (e) {
        return jsonResponse(400, { ok: false, error: e.message });
      }
      if (!body || !body.tool) {
        return jsonResponse(400, { ok: false, error: "请求体必须包含 tool 字段" });
      }

      try {
        const data = await ns.Ops.executeTool(body.tool, body.arguments || {});
        return jsonResponse(200, { ok: true, tool: body.tool, data });
      } catch (err) {
        return jsonResponse(400, { ok: false, tool: body.tool, error: String(err.message || err) });
      }
    });

    // 6. REST: Batch tool call
    registerEndpoint("/zotero-ai/api/batch", ["POST", "OPTIONS"], async (request) => {
      const auth = ns.Auth.verifyRequest(request);
      if (!auth.ok) return jsonResponse(auth.status, { ok: false, error: auth.error });

      let body;
      try {
        body = parseBody(request);
      } catch (e) {
        return jsonResponse(400, { ok: false, error: e.message });
      }
      if (!body || !Array.isArray(body.calls)) {
        return jsonResponse(400, { ok: false, error: "请求体必须包含 calls 数组" });
      }

      const stopOnError = body.stopOnError !== false;
      const results = [];
      let allOk = true;
      for (const call of body.calls) {
        try {
          const data = await ns.Ops.executeTool(call.tool, call.arguments || {});
          results.push({ ok: true, tool: call.tool, data });
        } catch (err) {
          allOk = false;
          results.push({ ok: false, tool: call.tool, error: String(err.message || err) });
          if (stopOnError) break;
        }
      }
      return jsonResponse(200, { ok: allOk, completed: results.length, total: body.calls.length, results });
    });

    // Ensure Zotero local HTTP server is running
    try {
      if (Zotero.Server && !Zotero.Server.initialized && typeof Zotero.Server.init === "function") {
        Zotero.Server.init();
      }
    } catch (e) {
      Zotero.debug(`[AIBridge] Zotero.Server.init check: ${e}`);
    }
  }

  function unregisterAll() {
    if (typeof Zotero === "undefined" || !Zotero.Server || !Zotero.Server.Endpoints) return;
    for (const p of REGISTERED_PATHS) {
      try {
        delete Zotero.Server.Endpoints[p];
      } catch (_e) {
        // ignore
      }
    }
  }

  ns.HttpRouter = {
    REGISTERED_PATHS,
    registerAll,
    unregisterAll
  };
})(this);
