---
title: 信息中心（导航、动态与榜单）
---

# 信息中心（导航、动态与榜单）

**「信息」**空间（快捷键 `Ctrl+5`，macOS 为 `⌘+5`）为 XCPC 选手提供统一的信息与模拟赛工作台，顶部分段为**「导航 | 动态 | 榜单」**（默认进入**「导航」**）：

- **导航**：集中检索评测平台、榜单、赛程官网、算法资料、赛事交流群与个人常用条目；
- **动态**：按需订阅选手博客、技术专栏与社区动态的本地纯净阅读器；
- **榜单**：离线优先的历年赛站榜单查阅与 5 小时防剧透本地虚拟参赛（VP）工作台。

索引与个人记录保存在用户全局数据库 `<dataDir>/info.db`（跨工作区共享，与题库目录隔离），赛站完整提交数据按需压缩缓存于 `<dataDir>/board_cache/`，由桌面端、`xcpc info` CLI 与只读 MCP 工具共用。左侧导航栏不显示未读红点或数字角标，保持日常零打扰。

---

## 导航视图（Directory，默认视图）

「导航」视图用于聚合远程/本地导航清单、信息源插件提供的导航（如 `xcpc-link`、`acmer-info`）与个人手动添加的常用条目：

- **分类栏**：左侧列出「置顶」和各来源的分类，多个来源时按来源分组并可折叠；右侧一次只显示一个分类。
- **检索**：分类栏顶部的搜索框会在全部条目中即时过滤（标题、简介、URL、可复制值、元信息、备注、详情与标签），结果按分类分区显示。
- **高频置顶**：悬停任意条目可一键**置顶**；有置顶条目时，进入「导航」默认打开「置顶」。
- **网格与表格双布局**：
  - **网格布局（`layout = "grid"`，默认）**：按窗口宽度自适应的等宽等高卡片，每张卡片显示站点图标、名称与一行简介，适合常用网站、OJ 与文档资料；点击由系统浏览器打开，亦支持可选一键复制胶囊。
  - **表格布局（`layout = "table"`）**：适合赛事交流群、比赛账号或口令等结构化对照列表；自动隐藏该分类下全空的可选列（如元信息、备注），窗口较窄时「备注」和「描述」会收进行内详情，提供一键复制胶囊（原位瞬态确认反馈）与可选外链跳转；带有 `detail` 的条目支持点击行内展开/收起详细说明。
- **个人条目**：在「导航」视图点击顶栏「添加」可维护个人常用链接或纯可复制条目（`url` 与 `copy_value` 至少填写其一），支持编辑、删除与置顶。

---

## 动态视图（Feed，按需订阅）

「动态」视图面向用户自主订阅选手博客、技术专栏与社区 RSS / Atom / JSON Feed，采用与题库一致的**列表-详情**双栏布局，内置本地纯净阅读器：

- **按需订阅与零打扰**：不预装任何默认动态流；尚未添加订阅源时，主内容区提供「添加订阅」与「导入 OPML」入口。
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

## 榜单与本地 VP（Standings & Local VP）

「榜单」视图显式分为**「模拟赛 (VP)」**与**「终榜浏览」**两种模式，将防剧透模拟赛与赛后终榜查阅物理隔离。所有榜单来源在进入本地缓存前均归一化为统一模型，并由 Rust 内存引擎按时间点、封榜状态与赛制规则实时重算排名。

### 终榜浏览与三大开放协议

- **双模式切换与可折叠侧栏**：切换到**「终榜浏览」**后，左侧提供可折叠的赛站目录侧栏，支持按年份、赛事类别与关键词快速检索赛站；右侧完整展示终榜表格，并在顶栏提供「开始 VP」入口。
- **三列排名与高密度分析**：终榜表格同时展示 `#`（总排名）、`R#`（正式队排名）与 `S#`（学校排名）三列，支持毫秒级按队伍名、学校/单位与分组（如正式队、打星队、女队）过滤，查看逐题过题数与通过率、一血（First Blood）、金/银/铜奖牌线与单队提交时间轴，并可切换计分赛制（跟随原比赛 / ICPC / CCPC 2026）。
- **原生三大开放协议**：
  - **RankLand（`.srk.json`）**：支持直接导入本地 `.srk.json` 文件，或订阅远程 HTTPS `.srk.json` 与通过官方索引插件按需拉取；
  - **XCPCIO 静态协议**：支持订阅 XCPCIO 兼容 HTTPS 镜像（`contest_list.json` + `config.json`/`team.json`/`run.json`）以及本地目录或 `.zip` 归档导入；
  - **CLICS Contest API**：支持只读 HTTPS REST 端点（如 DOMjudge `/api/v4`）与本地 CLICS Contest Package 目录或 `.zip` 导入。
- **本地导入与安全护栏**：支持通过桌面端「导入本地榜单」或 `xcpc info board import-local <path>` 自动识别 `.srk.json`、XCPCIO 目录/ZIP 与 CLICS 目录/ZIP；远程拉取强制 HTTPS（仅豁免本地回环地址），单场数据包与 ZIP 解压均受体积上限与防路径穿越（Zip Slip）保护。
- **独立压缩缓存与清理**：赛站完整队伍与提交数据以压缩文件保存在 `<dataDir>/board_cache/`，避免大量赛站数据膨胀 `info.db`；可在「管理源」中一键清理离线榜单缓存（或运行 `xcpc info board clear-cache`），清理不会影响本地 VP 历史与复盘笔记。

### 模拟赛（VP）：防剧透 5 小时本地虚拟参赛

- **防剧透 Finder 级联选赛**：在**「模拟赛 (VP)」**模式下，通过类似 Finder 的级联分栏（年份 → 赛事类型 → 赛站）挑选历史赛站，发起前默认隐藏终榜与各题通过率，避免提前剧透。设置虚拟队名、计分赛制（跟随原比赛 / ICPC / CCPC 2026）与是否模拟最后 1 小时封榜后即可直接开赛。
- **经典进度条与实时跟榜**：本地单调时钟驱动 5 小时倒计时，顶部配备经典 VP 进度条（左侧已用时间、中间运行/封榜/暂停状态、右侧剩余时间，末段以独立着色标出封榜窗口），支持暂停/继续、倍速（`1× / 2× / 5× / 10×`）与 `-5m / +5m` 偏移调整。榜单仅纳入当前经过时间之前的历史提交，虚拟队高亮置顶并实时展示当前名次与距下一奖牌线的题数/罚时差。
- **零依赖手动快捷记分**：顶栏按题号（`A`–`M` 等）提供一键 `+AC` / `+WA` 快捷记分，默认采用当前经过时间，支持行内微调时间或删除误触，无需绑定外部账号即可在任意 OJ 或离线环境下使用。
- **赛后复盘与训练联动**：
  - 5 小时结束或点击「结束并复盘」后，自动解除封榜并锁定最终虚拟排名与奖牌档位，展示逐题赛时表现与按真实赛场过题率排序的**建议补题顺序**，并支持撰写 Markdown 复盘笔记；
  - 点击「同步到当前工作区训练日志」（或运行 `xcpc info vp sync-training <session-id>`），可将本场 VP 的赛时 AC、尝试未过与建议补题条目原子追加到当前工作区的 `training/logs.jsonl`（未打开工作区或处于 `--read-only` 模式时自动禁用并提示原因）。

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

- **纯声明式插件**（仅含 `[[nav_packs]]` 与/或 `[[declarative_feeds]]` 且无敏感权限）：无需 `index.js`，安装即可启用，免信任弹窗。
- **QuickJS 动态信息源**（`[[info_feeds]]` / `nav_dynamic = true` / `[[board_sources]]`）：需声明 `[permissions].domains` 并经用户信任放行，在无文件系统与 DOM 访问的 QuickJS 沙箱中执行 `fetchInfoFeed`、`fetchInfoNav`、`fetchBoardIndex` 与 `fetchBoardContest`。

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

- 查看 `xcpc info` 全套源管理、同步、榜单、本地 VP 与 OPML 命令：[命令行手册（CLI）](../cli-mcp/cli.md)
- 查看供 AI Agent 只读查询缓存的 7 个信息中心 MCP 工具：[MCP 服务接入](../cli-mcp/mcp.md)
- 开发自定义 `info_source` 插件：[OJ 数据源、信息源与扩展点](../plugins/oj-and-extensions.md)
