# Zotero 双插件开发套件（兼容 Zotero 7 ~ 10.0.11）

本工作区包含两个独立开发、可独立安装并支持直接联动的 Zotero 插件（纯原生 JavaScript，零 Node.js / Python 构建依赖）：

1. **Zotero PDF Harvester**（`dist/zotero-pdf-harvester-1.1.0.xpi`）：多渠道学术全文 PDF 自动获取插件（支持 Sci-Hub 兜底获取 SCI 付费全文）。
2. **Zotero AI Bridge**（`dist/zotero-ai-bridge-1.1.0.xpi`）：赋予 AI 全面读取、写入与控制 Zotero 权限的插件（内置零依赖 **Streamable HTTP MCP** 服务 + **REST API**，并可直接联动插件一抓取全文 PDF、调用 Linter 更新元数据、写入右侧简记与逐页检索 PDF 证据）。
3. **Antigravity Skill（`zotero-verified-writing`）**：位于 `.agents/skills/zotero-verified-writing/SKILL.md`，规范 AI 学术写作四步全流程（Zotero 标号写作 → 建文件夹写简记 → Linter 更新元数据 + PDF Harvester 下全文 → 逐篇核查 PDF 原文位置并把报告放入同一文件夹与文献并列）。

---

## 一、安装到 Zotero 10.0.11

已提前打包好两个安装包，位于 `dist/` 目录：
- `dist/zotero-pdf-harvester-1.1.0.xpi`
- `dist/zotero-ai-bridge-1.1.0.xpi`

**安装步骤：**
1. 打开 Zotero 10.0.11。
2. 点击顶部菜单 **工具（Tools） → 插件（Plugins / Add-ons）**。
3. 点击右上角齿轮图标 ⚙️ → 选择 **Install Plugin From File...（从文件安装插件）**。
4. 分别选择上述两个 `.xpi` 文件完成安装（即装即生效，无需重启）。

> **修改源码后重新打包**：在项目根目录运行 `powershell -ExecutionPolicy Bypass -File .\build.ps1` 即可重新生成两个 `.xpi`。

---

## 二、插件 1：Zotero PDF Harvester（多渠道全文 PDF 获取）

### 1. 内置获取渠道（按优先级顺序尝试，命中真实 PDF 即停止）
| 渠道 ID | 说明 |
| :--- | :--- |
| `arxiv` | arXiv ID 直连 + 无 ID 时按标题精准匹配（相似度 ≥ 0.85） |
| `biorxiv` | bioRxiv / medRxiv 预印本全文直链 |
| `unpaywall` | Unpaywall v2 全球开放获取聚合（建议在设置中填写你的联系邮箱） |
| `openalex` | OpenAlex Works API（支持 DOI 与标题双路径检索） |
| `semantic_scholar` | Semantic Scholar Open Access PDF |
| `pmc` | PubMed Central（自动通过 NCBI ID Converter 转换 DOI/PMID → PMCID） |
| `europe_pmc` | Europe PMC 全文渲染直链 |
| `crossref` | Crossref TDM / 出版商 PDF 链接 |
| `core` | CORE 开放仓储（可选配置 API Key 提高限额） |
| `doaj` | DOAJ 开放获取期刊直链 |
| `scihub` | **Sci-Hub**（SCI 付费全文兜底，按 DOI 直连，多镜像自动故障转移，可在设置中增删镜像） |
| `landing_page` | DOI 落地页 / 条目 URL / 高校 EZproxy 代理页面智能解析 |
| `custom_resolvers` | **自定义解析源规则引擎**（支持多镜像故障转移、自定义 Header、HTML 自动提取 PDF 与自定义正则） |

> Sci-Hub 渠道说明：为条目提取 DOI 后，依次请求设置中的镜像地址（默认 `sci-hub.ee`、`sci-hub.se`、`sci-hub.st`、`sci-hub.ru`），从结果页自动识别 `<iframe id="pdf">` / `<embed>` / `location.href` 等方式给出的 PDF 直链并校验下载；单个镜像遇到验证码、无法访问或未收录时自动尝试下一个镜像。镜像地址可在 **PDF Harvester 设置 → Sci-Hub 镜像地址** 中调整（每行一个，按顺序尝试）。旧版本升级后首次运行会自动启用该渠道，可在渠道列表中随时取消勾选。

### 2. 安全校验与去重
- 每次下载均会校验二进制文件头 `%PDF-` 魔数与最小文件体积（默认 ≥ 8 KB），彻底避免将 403 页面、登录页或 HTML 错页误存进 Zotero。
- 默认跳过已有本地有效 PDF 附件的条目（也可通过右键“强制重新获取全文 PDF”覆盖）。
- 支持按“第一作者 - 年份 - 标题.pdf”规范命名附件，支持开启“新增条目自动后台获取”。

### 3. 使用方式
- **单篇/多选获取**：选中文献右键 → **获取全文 PDF（多渠道）** / **强制重新获取全文 PDF** / **探测可用 PDF 渠道（不下载）**。
- **整分类批量获取**：左侧分类右键 → **批量获取本分类缺失的全文 PDF**。
- **插件设置**：菜单栏 **工具 → PDF Harvester 设置...**（或在 Zotero 设置左侧栏选择 **PDF Harvester**）。

### 4. 配置自定义解析源规则（含高校代理 / 自定义镜像站点）
进入 **PDF Harvester 设置 → 自定义解析源规则引擎（JSON）**，可添加任意数量规则。支持占位符：`{doi}`、`{doi_encoded}`、`{title_encoded}`、`{pmid}`、`{pmcid}`、`{arxiv}`、`{url_encoded}`。

```json
[
  {
    "id": "my-custom-source",
    "name": "自定义镜像解析源",
    "enabled": true,
    "priority": 10,
    "mode": "html_extract",
    "urlTemplates": [
      "https://your-mirror-1.example/{doi}",
      "https://your-mirror-2.example/{doi}"
    ],
    "extractRegexes": [
      "(?:embed|iframe)[^>]+src=[\"']([^\"']+\\.pdf[^\"']*)[\"']"
    ],
    "headers": {}
  }
]
```
- `mode`: `"direct_pdf"`（URL 直接返回 PDF）、`"html_extract"`（先抓页面再自动从 `<meta name="citation_pdf_url">`、`<iframe>`、`<embed>`、`<object>`、`<a href="...pdf">` 以及 `extractRegexes` 中提取真实 PDF 链接下载）、`"auto"`（先判 PDF，若是 HTML 自动提取）。

---

## 三、插件 2：Zotero AI Bridge（AI 全权读写与控制 Zotero）

插件直接挂载在 Zotero 内置本地 HTTP 服务器（`127.0.0.1:23119`）上，**无需额外运行 Node.js 或 Python 后台进程**，打开 Zotero 即可连接！

### 1. 核心本地端点
- **Streamable HTTP MCP 端点**：`http://127.0.0.1:23119/zotero-ai/mcp`
- **健康检查**：`http://127.0.0.1:23119/zotero-ai/health`
- **REST 工具列表**：`http://127.0.0.1:23119/zotero-ai/api/tools`
- **REST 单次调用**：`POST http://127.0.0.1:23119/zotero-ai/api/call`
- **REST 批量调用**：`POST http://127.0.0.1:23119/zotero-ai/api/batch`
- **OpenAPI 3.0 文档**：`http://127.0.0.1:23119/zotero-ai/openapi.json`

### 2. 在 AI 客户端中接入 MCP

#### 方式 A：支持 Streamable HTTP MCP 的客户端（推荐：Antigravity / Cursor / Windsurf / Cline 等）
```json
{
  "mcpServers": {
    "zotero": {
      "url": "http://127.0.0.1:23119/zotero-ai/mcp"
    }
  }
}
```
> 若你在 Zotero 设置 → **AI Bridge** 中开启了 Bearer Token 鉴权，直接点击面板中的 **复制 MCP 配置 JSON** 即可自动带上 `Authorization` 请求头。

#### 方式 B：仅支持 stdio MCP 的客户端（零依赖 Windows PowerShell 桥接）
```json
{
  "mcpServers": {
    "zotero": {
      "command": "powershell.exe",
      "args": [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        "d:/Antigravity/Zotero/zotero-ai-bridge/bridge-clients/mcp-stdio-bridge.ps1"
      ]
    }
  }
}
```

### 3. PowerShell 快速验证连接
安装并启用插件后，在 PowerShell 中运行以下命令即可验证服务是否就绪：

```powershell
# 1. 健康检查
Invoke-RestMethod http://127.0.0.1:23119/zotero-ai/health

# 2. 通过 REST API 调用工具（查看 Zotero 当前状态）
$body = @{ tool = "get_zotero_status"; arguments = @{} } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:23119/zotero-ai/api/call -ContentType "application/json" -Body $body
```

### 4. 已开放的 32 项 AI 全权控制工具
- **状态与界面操控**：`get_zotero_status`、`get_selected_items`、`select_items`（界面高亮定位条目）、`select_collection`（界面切换分类）、`open_pdf_in_reader`（直接打开 PDF 阅读器并跳转指定页码）
- **文库与分类管理**：`list_libraries`、`list_collections`、`create_collection`、`update_collection`、`delete_collection`
- **检索与深度读取**：`search_items`、`get_item`、`get_item_fulltext`（提取 PDF 纯文本全文，支持分段）、`search_item_pdf_evidence`（逐页检索 PDF 证据并返回精确页码、邻近章节与逐字原文摘录）、`list_tags`、`list_item_types_and_fields`
- **插入、编辑与元数据规范**：`create_item`、`create_item_by_identifier`（传入 DOI/arXiv/PMID/ISBN 自动联网建库，支持 `autoFetchPdf: true` 一步抓全文）、`update_item`、`set_item_remark`（无损写入 Zotero Style 右侧“简记”`remark:` 行）、`run_linter_update`（调用 Zotero Linter 更新并格式化元数据）、`delete_items`、`manage_item_collections`、`manage_item_tags`
- **PDF 与附件控制**：`attach_pdf_from_file`（本地磁盘导入/链接）、`attach_pdf_from_url`（URL 下载并校验 PDF）、`fetch_fulltext_pdf`（直接联动 **PDF Harvester** 多渠道抓取全文）、`get_attachment_info`
- **笔记、批注与维护**：`create_note`（支持 Markdown 自动转富文本，支持通过 `collectionKeys` 将独立报告笔记放入左侧指定文件夹与文献并列）、`update_note`、`get_annotations`（读取 PDF 高亮与批注）、`export_citations`（导出 BibTeX/RIS/CSL-JSON）、`find_duplicates`（查重）

### 5. 安全与权限控制
进入 Zotero **工具 → Zotero AI Bridge 设置与权限控制...** 可随时：
- 独立开关 **总服务**、**读取权限**、**写入与控制权限**、**删除权限**；
- 一键启用 **Bearer Token 鉴权** 并随机生成密钥；
- 实时查看或清空 **AI 操作审计日志**（记录每次工具调用、耗时与执行结果）。
