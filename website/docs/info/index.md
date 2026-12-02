---
title: 信息中心（导航与动态）
---

# 信息中心（导航与动态）

**「信息」**空间（快捷键 `Ctrl+5`，macOS 为 `⌘+5`）为 XCPC 选手提供统一的信息聚合入口，顶部分段为**「导航 | 动态」**（默认进入**「导航」**）：前者用于集中检索评测平台、榜单、赛程官网、算法资料、赛事交流群与个人常用条目，后者为用户按需订阅的博客、专栏与社区动态阅读器。

数据以用户全局缓存的形式保存在 `<dataDir>/info.db`（跨工作区共享，与题库目录隔离），并由桌面端、`xcpc info` CLI 与只读 MCP 工具共用。左侧导航栏不显示未读红点或数字角标，保持日常零打扰。

---

## 导航视图（Directory，默认视图）

「导航」视图用于聚合远程/本地导航清单、插件导航包（如纯声明式官方资源导航包 `official-xcpc-starter-pack`）与个人手动添加的常用条目：

- **检索与分类**：顶部提供跨标题、简介、URL、可复制值、元信息、备注、详情与标签的即时过滤，以及分类胶囊条（`全部` + 各分类 + `个人链接`）。
- **高频置顶**：悬停任意条目可一键**置顶**；存在已置顶条目时会在顶部独立呈现置顶区，跨来源统一排序。
- **网格与表格双布局**：
  - **网格布局（`layout = "grid"`，默认）**：2–3 列自适应紧凑平铺，适合常用网站、OJ 与文档资料，点击直接由系统浏览器打开，亦支持可选一键复制胶囊。
  - **表格布局（`layout = "table"`）**：适合赛事交流群、比赛账号或口令等结构化对照列表；自动隐藏该分类下全空的可选列（如元信息、备注），提供一键复制胶囊（原位瞬态确认反馈）与可选外链跳转；带有 `detail` 的条目支持点击行内展开/收起详细说明。
- **个人条目**：点击顶栏「添加链接」可维护个人常用链接或纯可复制条目（`url` 与 `copy_value` 至少填写其一），支持编辑、删除与置顶。

---

## 动态视图（Feed，按需订阅）

「动态」视图面向用户自主订阅选手博客、技术专栏与社区 RSS / Atom / JSON Feed，采用与题库一致的**列表-详情**双栏布局，内置本地纯净阅读器：

- **按需订阅与零打扰**：应用核心与官方资源导航包均不预装默认动态流；尚未添加订阅源时，主内容区直接提供「添加订阅源」「导入 OPML」与「浏览信息源插件」入口。
- **筛选与全文检索**：顶部支持即时全文检索、按来源筛选、切换「全部 / 未读 / 已收藏」以及批量「全部标为已读」。
- **零阻塞刷新**：进入视图时自动对已过冷却期的启用源并发静默刷新，同时立即展示本地缓存；原生 HTTP 源自动使用 `ETag` / `If-Modified-Since` 条件请求且不发送 `Referer`，响应内容未变时跳过重解析，单源失败采用指数退避且互不干扰。
- **保留策略**：按稳定去重键增量合并条目，绝不覆盖既有的已读与收藏状态；单源未收藏条目默认保留最新 200 条，**已收藏条目永不自动淘汰**。
- **安全清洗与隐私保护**：所有 HTML / Markdown 正文均在 Core 中按白名单清洗为规范 Markdown（保留标题、表格、代码块与数学公式语法，剥离脚本与表单）；**不自动拉取文章内远程图片**，远程图片统一降级为可点击的外链占位块；外链与跳转链接仅允许 `http://` 与 `https://` 协议。

### 动态视图快捷键

在输入框未聚焦时，可完全脱离鼠标浏览动态流：

| 按键 | 操作 |
| :--- | :--- |
| `j` / `↓` | 下一条动态 |
| `k` / `↑` | 上一条动态 |
| `m` | 切换已读 / 未读 |
| `s` | 切换收藏（标星） |
| `o` | 在系统浏览器中打开原文 |
| `r` | 刷新当前动态源 |

---

## 三层开放信息源

应用核心不硬编码任何第三方站点清单或默认订阅列表。用户可通过「管理源」弹窗、`xcpc info` CLI 或插件仓库按需组合三类信息源：

### 1. 原生标准订阅源（免插件）

- **标准动态 Feed**：直接订阅 **RSS 2.0**、**Atom 1.0** 与 **JSON Feed 1.1**（自动探测 UTF-8 / GBK / GB18030 编码并绝对化相对链接）。
- **OPML 2.0 导入与导出**：支持从其他阅读器批量导入标准订阅列表（自动去重并校验 HTTPS），或将原生 `feed_url` 源导出为标准 `.opml` 文件。
- **远程 / 本地导航清单（TOML / JSON）**：直接订阅托管在 HTTPS 上的静态导航文件或读取本地清单文件（单文件上限 2 MiB，最多 64 个分类、1000 条记录），支持网格（`grid`）与表格（`table`）两种分类布局以及可复制/可展开条目字段：

```toml
schema_version = 1
name = { zh = "XCPC 常用资源", en = "XCPC Resource Directory" }

[[categories]]
id = "oj"
name = { zh = "评测平台", en = "Online Judges" }
order = 10
layout = "grid" # 默认 "grid"，可选 "table"

[[categories]]
id = "groups"
name = { zh = "赛事与交流群", en = "Contest & Community Groups" }
order = 20
layout = "table"
column_labels = { copy = { zh = "群号", en = "Group ID" }, meta = { zh = "平台", en = "Platform" }, note = { zh = "备注", en = "Note" } }

[[entries]]
id = "codeforces"
category = "oj"
title = "Codeforces"
url = "https://codeforces.com"
description = { zh = "高频算法竞赛与题库平台", en = "Competitive programming contests and problemset" }
tags = ["contest", "rating"]

[[entries]]
id = "icpc-east-asia-qq"
category = "groups"
title = { zh = "ICPC 东亚交流群", en = "ICPC East Asia Group" }
copy_value = "123456789"                                    # url 与 copy_value 至少提供其一（copy_value <= 256 字符）
copy_label = { zh = "复制群号", en = "Copy ID" }            # 可选
meta = "QQ"                                                 # 可选
note = { zh = "需备注学校与姓名", en = "Include school & name" } # 可选
detail = { zh = "入群规则与管理员说明……", en = "Group rules..." } # 可选（<= 4096 字符），表格行内可展开
tags = ["icpc", "qq"]
```

### 2. 纯声明式提取描述符（免信任弹窗）

针对无标准 RSS 但页面结构规整的官方公告页或公开 JSON 接口，可通过纯 TOML / JSON 描述符将单次只读 HTTPS GET 响应映射为标准动态条目。描述符非图灵完备、不包含任何可执行脚本，在插件中以 `[[declarative_feeds]]` 声明时**不触发信任弹窗**：

```toml
schema_version = 1
id = "example-announcements"
name = { zh = "赛事公告", en = "Contest Announcements" }
url = "https://example.org/news"
mode = "html"                  # "html" 或 "json"
ttl_seconds = 3600

[extract]
item_selector = "table.news tbody tr"   # HTML CSS 选择器，或 JSON 点分路径
title = "td:nth-child(1) a"             # 可使用 @attr 提取属性
url = "td:nth-child(1) a@href"
published_at = "td:nth-child(2)"        # 可选，支持 ISO-8601 / YYYY-MM-DD / Unix 秒
summary = "td:nth-child(3)"             # 可选
```

安全护栏：仅允许单次 `https://`（回环地址豁免）只读 GET 请求、描述符文件上限 `256 KiB`、响应体上限 `2 MiB`、单次最多提取 `100` 条记录。

### 3. 信息源插件（`info_source` 能力）

需要打包精选导航集、声明式提取规则或通过 QuickJS 沙箱聚合复杂接口时，可安装或编写 `info_source` 插件：

- **纯声明式插件**（仅含 `[[nav_packs]]` 与/或 `[[declarative_feeds]]` 且无敏感权限）：无需 `index.js`，安装即可启用，免信任弹窗。官方提供的 `official-xcpc-starter-pack` 即为纯声明式资源导航包（仅含 `[[nav_packs]]`，不含动态源与脚本）。
- **QuickJS 动态信息源**（`[[info_feeds]]` / `nav_dynamic = true`）：需声明 `[permissions].domains` 并经用户信任放行，在无文件系统与 DOM 访问的 QuickJS 沙箱中执行 `fetchInfoFeed` / `fetchInfoNav`。

完整清单规范与开发示例参见[OJ 数据源、信息源与扩展点](../plugins/oj-and-extensions.md)。

---

## 按工作区隐藏信息空间

在纯出题或团队协作工作区中，如果不需要在左侧导航栏显示「信息」入口，可在工作区根目录的 `workspace.toml` 中关闭：

```toml
# workspace.toml
info = false
```

- 未配置 `info` 字段或设为 `true` 时，信息空间默认启用。
- 设为 `false` 后，左侧导航栏将隐藏「信息」槽位，后续空间快捷键自动顺移；该设置仅作用于当前工作区，不会删除用户全局 `<dataDir>/info.db` 中的订阅与收藏数据。

---

## 下一步

- 查看 `xcpc info` 全套管理、同步与 OPML 命令：[命令行手册（CLI）](../cli-mcp/cli.md)
- 查看供 AI Agent 只读查询缓存的 4 个 MCP 工具：[MCP 服务接入](../cli-mcp/mcp.md)
- 开发自定义 `info_source` 插件：[OJ 数据源、信息源与扩展点](../plugins/oj-and-extensions.md)
