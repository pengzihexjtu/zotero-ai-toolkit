/* global Zotero */
(function (root) {
  "use strict";

  const ns = (root.AIBridgeModules = root.AIBridgeModules || {});

  const SERVER_INFO = {
    name: "zotero-ai-bridge",
    version: "1.1.0"
  };

  const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];

  const RESOURCES = [
    {
      uri: "zotero://status",
      name: "Zotero Status",
      description: "当前 Zotero 运行状态、选中分类与联动插件状态",
      mimeType: "application/json"
    },
    {
      uri: "zotero://libraries",
      name: "Zotero Libraries",
      description: "所有个人文库与群组文库列表",
      mimeType: "application/json"
    },
    {
      uri: "zotero://collections",
      name: "Zotero Collections",
      description: "当前文库的完整分类树",
      mimeType: "application/json"
    },
    {
      uri: "zotero://selection",
      name: "Selected Items",
      description: "Zotero 主界面当前选中的文献详情",
      mimeType: "application/json"
    }
  ];

  const PROMPTS = [
    {
      name: "review_selected_papers",
      description: "读取 Zotero 当前选中文献的元数据、批注与全文摘要，并生成结构化综述笔记写回 Zotero。",
      arguments: [
        {
          name: "focus",
          description: "可选：关注维度（如研究方法、实验对比、局限性）",
          required: false
        }
      ]
    },
    {
      name: "organize_missing_pdfs",
      description: "查找当前文库中缺少 PDF 的文献，并批量触发多渠道全文 PDF 获取。",
      arguments: [
        {
          name: "collectionKey",
          description: "可选：限定处理的分类 key",
          required: false
        }
      ]
    }
  ];

  function jsonRpcResult(id, result) {
    return { jsonrpc: "2.0", id, result };
  }

  function jsonRpcError(id, code, message, data) {
    const err = { code, message };
    if (data !== undefined) err.data = data;
    return { jsonrpc: "2.0", id: id === undefined ? null : id, error: err };
  }

  async function handleResourceRead(uri) {
    let data;
    if (uri === "zotero://status") {
      data = await ns.Ops.executeTool("get_zotero_status", {});
    } else if (uri === "zotero://libraries") {
      data = await ns.Ops.executeTool("list_libraries", {});
    } else if (uri === "zotero://collections") {
      data = await ns.Ops.executeTool("list_collections", {});
    } else if (uri === "zotero://selection") {
      data = await ns.Ops.executeTool("get_selected_items", { full: true });
    } else {
      throw new Error(`未知资源 URI：${uri}`);
    }
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(data, null, 2)
        }
      ]
    };
  }

  function handlePromptGet(name, args) {
    const p = args || {};
    if (name === "review_selected_papers") {
      const focus = p.focus ? `重点分析维度：${p.focus}。` : "";
      return {
        description: "综述 Zotero 当前选中的文献",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `请调用 get_selected_items 读取我在 Zotero 中选中的文献；如有需要可调用 get_annotations 和 get_item_fulltext 获取批注与正文。${focus}请提炼核心贡献、方法与对比结论，最后询问我是否调用 create_note 写回 Zotero 笔记。`
            }
          }
        ]
      };
    }
    if (name === "organize_missing_pdfs") {
      const scope = p.collectionKey ? `分类 ${p.collectionKey} 中` : "当前文库中";
      return {
        description: "补全缺失的全文 PDF",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `请调用 search_items（设置 hasPdf: false）查找${scope}缺少 PDF 附件的文献列表，然后调用 fetch_fulltext_pdf 批量获取全文 PDF 并向我汇报成功与未命中的条目清单。`
            }
          }
        ]
      };
    }
    throw new Error(`未知 Prompt：${name}`);
  }

  async function handleSingleMessage(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return jsonRpcError(msg ? msg.id : null, -32600, "Invalid JSON-RPC 2.0 Request");
    }

    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    try {
      if (method === "notifications/initialized" || method === "notifications/cancelled") {
        return null; // Notification: no JSON-RPC response body required
      }

      if (method === "ping") {
        return isNotification ? null : jsonRpcResult(id, {});
      }

      if (method === "initialize") {
        const requestedVersion = params && params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
          ? requestedVersion
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        return jsonRpcResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false }
          },
          serverInfo: SERVER_INFO,
          instructions:
            "你已连接到本地 Zotero 桌面客户端（Zotero AI Bridge）。你可以直接检索文献、创建/编辑条目与分类、导入本地或网络 PDF、联动 PDF Harvester 多渠道获取全文、读取 PDF 全文与批注、写入笔记并操控 Zotero 界面选中或打开 PDF。"
        });
      }

      if (method === "tools/list") {
        const tools = ns.Ops.listToolDefinitions().map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema
        }));
        return jsonRpcResult(id, { tools });
      }

      if (method === "tools/call") {
        const toolName = params && params.name;
        const toolArgs = (params && params.arguments) || {};
        if (!toolName) {
          return jsonRpcError(id, -32602, "Missing params.name");
        }
        try {
          const result = await ns.Ops.executeTool(toolName, toolArgs);
          return jsonRpcResult(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify(result, null, 2)
              }
            ],
            isError: false
          });
        } catch (toolErr) {
          return jsonRpcResult(id, {
            content: [
              {
                type: "text",
                text: JSON.stringify({ error: String(toolErr.message || toolErr) }, null, 2)
              }
            ],
            isError: true
          });
        }
      }

      if (method === "resources/list") {
        return jsonRpcResult(id, { resources: RESOURCES });
      }

      if (method === "resources/read") {
        const uri = params && params.uri;
        if (!uri) return jsonRpcError(id, -32602, "Missing params.uri");
        const content = await handleResourceRead(uri);
        return jsonRpcResult(id, content);
      }

      if (method === "prompts/list") {
        return jsonRpcResult(id, { prompts: PROMPTS });
      }

      if (method === "prompts/get") {
        const pname = params && params.name;
        if (!pname) return jsonRpcError(id, -32602, "Missing params.name");
        const promptRes = handlePromptGet(pname, params.arguments);
        return jsonRpcResult(id, promptRes);
      }

      return isNotification ? null : jsonRpcError(id, -32601, `Method not found: ${method}`);
    } catch (e) {
      Zotero.debug(`[AIBridge][MCP] Error handling ${method}: ${e}`);
      return isNotification ? null : jsonRpcError(id, -32603, String(e.message || e));
    }
  }

  /**
   * Handle an incoming MCP JSON-RPC payload (object or batch array).
   * Returns { statusCode, body } where body is null for pure notifications (HTTP 202).
   */
  async function handleRpcPayload(payload) {
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return { statusCode: 400, body: jsonRpcError(null, -32600, "Empty batch") };
      }
      const responses = [];
      for (const item of payload) {
        const res = await handleSingleMessage(item);
        if (res !== null) responses.push(res);
      }
      if (responses.length === 0) {
        return { statusCode: 202, body: null };
      }
      return { statusCode: 200, body: responses };
    }

    const single = await handleSingleMessage(payload);
    if (single === null) {
      return { statusCode: 202, body: null };
    }
    return { statusCode: 200, body: single };
  }

  ns.McpServer = {
    SERVER_INFO,
    RESOURCES,
    PROMPTS,
    handleRpcPayload
  };
})(this);
