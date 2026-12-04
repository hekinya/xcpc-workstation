<p align="center">
  <img src="./assets/brand/icon-128.png" width="96" height="96" alt="XCPC Workstation" />
</p>

<h1 align="center">XCPC Workstation</h1>

<p align="center">
  本地优先的个人 XCPC 全流程工作站 —— 集多平台训练看板与成长体系、离线看榜与本地模拟赛（VP）、离线算法百科与资讯阅读、算法模板与团队参考手册（TRD）、开放目录题库与 Typst 题面出版、题目构建验收与数据包流转、沙箱扩展生态于一体，原生支持 CLI 与 AI Agent / MCP。
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="./README_EN.md">English</a>
</p>

<p align="center">
  <a href="https://lihaoze123.github.io/xcpc-workstation/"><img src="https://img.shields.io/badge/Docs-%E5%9C%A8%E7%BA%BF%E6%96%87%E6%A1%A3-0B6989" alt="在线文档" /></a>
  <a href="https://github.com/lihaoze123/xcpc-workstation/releases"><img src="https://img.shields.io/github/v/release/lihaoze123/xcpc-workstation?include_prereleases&label=Release&color=0B6989" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-52525B" alt="License" /></a>
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS-52525B" alt="Platform" />
  <img src="https://img.shields.io/badge/QQ%E7%BE%A4-1134941278-0B6989" alt="QQ 群 1134941278" />
</p>

<p align="center">
  <img src="./docs/images/training.png" width="100%" alt="XCPC Workstation 训练看板总览：跨平台核心指标、成长进度、过去一年热力图、原生难度分布与趋势、标签统计与多平台 Rating 曲线" />
</p>

---

## 核心场景

### 日常训练与个人成长

- **多平台训练看板**：内置 Codeforces、AtCoder 增量同步，支持就地安装洛谷、牛客竞赛、QOJ 等官方 OJ 扩展与内置网页登录；自动合并外部提交与本地 `training/logs.jsonl` 记录，训练状态永不写入题库内容文件。提供总览仪表盘（跨平台指标、过去一年热力图、平台原生难度分布与近半年趋势、标签统计、各 OJ 独立 Rating 曲线）、单行提交检索（支持一键收入题库并拉取题面与样例）；近期赛程在「信息 → 赛程」。
- **算法技能树、题单与成就**：内置面向算法竞赛的知识图谱画布，基于历史提交与已验证算法模板自动推导熟练度，支持单节点与整域手动标记；融合内置综合题单、扩展题单与工作区自定义题单，并提供可按历史时间戳回溯解锁日期的里程碑成就体系。

<p align="center">
  <img src="./docs/images/progression.png" width="100%" alt="XCPC Workstation 成长视图：算法技能树画布、领域进度栏与节点检查器" />
</p>

### 备赛信息中心

- **离线看榜与本地模拟赛（VP）**：原生解析 RankLand（`.srk.json`）、XCPCIO 与 CLICS Contest API（含本地导入与压缩缓存），按赛事类型与赛季/省份分层浏览，比赛页严格防剧透；支持一键发起 5 小时本地 VP（实时封榜重算、置顶本队行快捷键记分、倍速与时间校正）、赛后自动揭榜、建议补题顺序、复盘笔记以及一键同步至训练日志。
- **离线算法百科**：支持通过扩展一键安装离线知识包，或零拷贝直挂本地 OI-wiki、CP-Algorithms 与个人 Markdown 笔记目录；纯 Rust 离线渲染数学公式（KaTeX）、语法高亮代码、折叠提示块与多语言选项卡，提供毫秒级中英文全文检索、抗重构个人批注、一键存为算法模板草稿，以及与算法技能树的双向跳转联动。
- **精选导航与零打扰动态阅读**：聚合远程/本地导航清单（网格卡片与紧凑表格双布局、一键复制胶囊、高频置顶与个人条目），以及按需订阅的 RSS / Atom / JSON Feed 与内置官方公告/更新日志源；采用原生排版阅读器（正确渲染数学公式与嵌套列表、支持 `j`/`k` 全键盘浏览与关键词过滤、默认不自动拉取外链图片），侧栏零红点打扰。

<p align="center">
  <img src="./docs/images/info.png" width="100%" alt="XCPC Workstation 信息中心：精选资源导航、动态阅读器、离线看榜与本地 VP、离线算法百科" />
</p>

### 算法模板与团队参考手册（TRD）

- **同源维护与自动验证**：在开放目录 `snippets/` 与 `trds/` 中统一管理 C++ 代码、数学说明与验证脚本；自动解析 `#include` 依赖图，支持一键单文件 C++ 展开（`xcpc bundle`）、逐行累计校验短哈希，以及本地自测、工作区题库、Library Checker（按需缓存）三源自动验证。
- **印刷级参考手册排版**：内置横向三栏紧凑风（`trd-compact`）与书册风（`trd-book`）模板，支持自定义排版模板扩展、实时预览与可逆定稿归档。

<p align="center">
  <img src="./docs/images/trd.png" width="100%" alt="XCPC Workstation 团队参考手册（TRD）工作台：章节大纲、横向三栏实时预览与逐行累计校验短哈希" />
</p>

### 题库、组卷与题面出版

- **零 TeX 环境，毫秒级实时预览**：基于原生 [Typst](https://typst.app/) 引擎与分块增量渲染，无需安装数 GB 的 TeX Live。内置对齐 `olymp.sty` 中文版的 `olymp-classic`、贴近 CCF CSP/NOI 规范的 `cnoi-classic` 与 `minimal` 三套声明式模板，支持自定义与插件排版模板、独立题解模板、离线内置绘图与演示宏包（`cetz`、`pinit`、`mannot`、`touying`）以及整本试题册与题解册导出。
- **开放目录与多人 Git 协同**：题目、比赛与模板全部以纯文本 Markdown + TOML 存储，个人缓存与配置完全隔离在用户数据目录；题库支持持久化分组侧栏、动态视图分组、多选批量操作与 `Ctrl+K` 命令面板；比赛以活引用组卷，定稿后将源文件、生效模板与两本 PDF 固化至只读 `snapshot/` 目录永久复现。

<p align="center">
  <img src="./docs/images/studio.png" width="100%" alt="XCPC Workstation 出版工作室：左侧大纲、中间 Markdown/LaTeX/Typst 编辑器、右侧毫秒级实时预览" />
</p>

### 题目构建、严格验收与数据包流转

- **完整题型与严格门禁**：调用本机原生 `g++` / `clang++` 与内置最新版 `testlib.h`，提供编译/生成/运行三级内容哈希缓存与进程监控，覆盖传统题、stdio 交互题、函数式交互题（`grader/` 单进程与双进程）、多轮通信题与 OI 子任务部分分；支持标准与自定义 Checker/Validator 自测、随机对拍、ASan/UBSan 体检、外部验题人零污染试跑与 `--strict` 严格验收门禁。
- **多生态数据包互通**：原生支持无损纯源码 **XCPC 标准包（`.xcpc.zip`）** 跨工作区分享与交接；支持一键导入 Polygon 单题或整场 ZIP，以及一键导出 DOMjudge 与 Hydro 最小集合 ZIP（自动剔除内部解法与生成器，内嵌 Typst 题面 PDF）。

<p align="center">
  <img src="./docs/images/build.png" width="100%" alt="XCPC Workstation 题目构建与验收视图：测试矩阵、交互与子任务检查、严格验收门禁" />
</p>

### 扩展生态、CLI 与 AI Agent / MCP

- **统一扩展管理与安全沙箱**：全部扩展（OJ 数据源、信息源、知识库、排版模板、训练成长包与工具）统一在 **「设置 → 扩展」** 管理，各业务空间亦可通过 **「获取更多」** 弹窗就地安装；**「工具」** 空间专注于运行已安装的离线小工具（如 CodeSnap、图论与几何画板、数论与位运算工作台、字符串调试器、复杂度估算等）。后台逻辑运行于 Core QuickJS 沙箱，交互界面运行于纯 Web `<WebView>` 沙箱，敏感权限均受 Rust Core 强制信任门控与白名单保护。
- **统一 Rust Core 与 AI Agent 协同**：桌面端、`xcpc` 命令行与 `xcpc mcp`（stdio）共用同一套 Rust Core；`xcpc mcp` 内建题面与出题工作流指南资源（MCP Resources），开箱即可配合 Claude Desktop、Cursor、Codex 等客户端审题、组卷、验题、维护模板或查询训练与百科（支持 `--read-only` 只读守卫）。
- **轻量原生与精致体验**：非 Electron 原生桌面架构，内存占用低、交互流畅；内置 9 套浅/深双模式配色预设、中英双语实时热切换、斜杠命令、悬浮公式预览、Vim 模式，并提供独立开发者诊断窗口（`Ctrl+Shift+D`），主工作区保持零技术噪音。

---

## 下载与安装

前往 [GitHub Releases](https://github.com/lihaoze123/xcpc-workstation/releases) 下载最新版本（所有桌面安装包均附带 `xcpc` 命令行工具）：

| 平台 | 推荐安装包 | 说明 |
| :--- | :--- | :--- |
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64-setup.exe` | 每用户安装器（免管理员权限，可选将 `xcpc` 加入 PATH，支持应用内自动更新） |
| **Windows (x86_64)** | `xcpc-workstation-*-windows-x86_64.zip` | 绿色便携包（含桌面端与 `xcpc.exe`） |
| **macOS (Apple Silicon)** | `xcpc-workstation-*-macos-aarch64.dmg` / `.tar.gz` | 拖拽安装镜像（`.app` 内置 `xcpc` CLI）；`.tar.gz` 支持应用内自动更新 |
| **Debian / Ubuntu** | `xcpc-workstation_*_amd64.deb` | `sudo apt install ./xcpc-workstation_*_amd64.deb` |
| **Arch Linux** | `xcpc-workstation-*-x86_64.pkg.tar.zst` | `sudo pacman -U xcpc-workstation-*-x86_64.pkg.tar.zst` |
| **Linux 通用** | `xcpc-workstation-*-linux-x86_64.AppImage` / `.tar.gz` | AppImage 赋权即可运行；`.tar.gz` 支持应用内自动更新 |
| **纯 CLI / MCP** | `xcpc-cli-*-{linux,windows,macos}-*.{tar.gz,zip}` | 仅包含无头 `xcpc` 二进制，适合服务器与 Agent 环境 |

> **Linux 运行依赖**：桌面端基于原生 GTK4 + WebKitGTK 6.0，`.deb` 与 `.pkg.tar.zst` 会自动声明依赖；使用 AppImage 或 `.tar.gz` 时请确保系统已安装 `gtk4` 与 `webkitgtk-6.0`。

---

## 快速开始

### 桌面端

1. 启动 **XCPC Workstation**，点击 **「新建工作区」**，按你的主要用途选择入口：
   - **「刷题训练」**：快速建立个人工作区并直接进入 **训练** 空间，绑定 OJ 账号同步历史提交、探索算法技能树与题单，或在 **信息** 空间开启本地 VP、查阅离线算法百科与技术动态。
   - **「出题与排版」**：选择默认题面版式后，可点击 **「从示例创建」** 一键释放内置示例工作区，立即体验题面实时预览、整本 PDF 导出、算法模板与题目严格验收。
2. 使用 `Ctrl+K`（macOS 为 `⌘+K`）打开命令面板快速跳转与执行动作（输入 `>` 仅搜动作，输入 `oi:` / `cp:` / `skill:` 检索百科与技能），使用 `Ctrl+/` 查看全部快捷键。

### 命令行（CLI）

```bash
# 同步 OJ 训练数据并查看成长进度
xcpc sync
xcpc -w ./my-xcpc training progression

# 检索离线百科与查看榜单 / VP 记录
xcpc info wiki search "线段树"
xcpc info board list

# 初始化内置示例工作区（加 --lang en 释放英文示例，加 --with-skills 装入官方 AI Skill）
xcpc init --example ./my-xcpc

# 构建整本试题册与题解册 PDF（输出至 my-xcpc/build/）
xcpc -w ./my-xcpc build contest welcome-round
xcpc -w ./my-xcpc build contest welcome-round --editorial

# 严格验收题目包并导出 XCPC 标准包 / Hydro / DOMjudge 数据包
xcpc -w ./my-xcpc package build interval-sum --strict
xcpc -w ./my-xcpc export xcpc contest oi-mock
xcpc -w ./my-xcpc export hydro contest oi-mock
```

---

## AI Agent / MCP 接入

将以下配置添加到 Claude Desktop、Cursor、Codex 或其他支持 stdio MCP 的客户端（也可在桌面端 **「设置 → 工作区」** 一键复制当前工作区的配置）：

```json
{
  "mcpServers": {
    "xcpc-workstation": {
      "command": "xcpc",
      "args": ["-w", "/path/to/your/workspace", "mcp"]
    }
  }
}
```

- 在 `args` 中追加 `"--read-only"` 可将 Agent 限制为只读审题、检索与分析模式。
- `xcpc mcp` 已通过 MCP Resources 内建题面格式、`problem.toml`、出题工作流与组卷模板指南，无需额外配置即可读取；如需更细粒度的工作流指令，也可通过 `xcpc init --with-skills` 装入官方 Skill（[`xcpc-problem-creator`](./skills/xcpc-problem-creator/SKILL.md)、[`xcpc-trd-curator`](./skills/xcpc-trd-curator/SKILL.md)、[`xcpc-plugin-creator`](./skills/xcpc-plugin-creator/SKILL.md)）。

---

## 扩展生态

在桌面端 **「设置 → 扩展」** 或各空间的 **「获取更多」** 弹窗中，可直接浏览并安装官方扩展仓库 [`xcpc-plugins`](https://github.com/lihaoze123/xcpc-plugins) 中的 OJ 数据源（洛谷 / 牛客竞赛 / QOJ）、离线知识包、信息源与榜单、排版模板、训练成长包以及交互小工具，亦可通过 CLI 开发与联调自定义扩展：

```bash
xcpc plugin init ./my-tool --template ui
xcpc plugin link ./my-tool
xcpc plugin check ./my-tool
```

完整的扩展清单规范、`@xcpc-workstation/plugin-sdk` API 与安全模型见 [在线插件开发文档](https://lihaoze123.github.io/xcpc-workstation/plugins/) 与 [`docs/plugin-development.md`](./docs/plugin-development.md)。

---

## 中文字体说明

发行版二进制已内置 **Latin Modern**（正文、数学、等宽）与 **JetBrains Mono**（代码块），安装后即可开箱生成完整 PDF；中文字符默认自动回退到系统字体（如 Windows 宋体/黑体/楷体或 Linux 的 Noto CJK）。

如需获得与 `olymp.sty`（`ctex` `fontset=founder`）基准一致的中文出版版式，可将方正书宋 / 黑体 / 楷体 / 仿宋字体文件放入可执行文件同级的 `fonts/` 目录，或通过环境变量 `XCPC_FONT_DIRS` 指定字体目录。详见 [在线字体配置指南](https://lihaoze123.github.io/xcpc-workstation/getting-started/fonts/)。

---

## 文档与版本动态

- **在线用户与开发者文档**：[https://lihaoze123.github.io/xcpc-workstation/](https://lihaoze123.github.io/xcpc-workstation/)
- **版本更新记录**：完整发布历史与近期变更见 [`CHANGELOG.md`](./CHANGELOG.md)
- **内部架构与设计规格**：见 [`docs/`](./docs/README.md)

<details>
<summary><strong>从源码构建与开发测试（Nix Flake）</strong></summary>

仓库使用 Nix Flake 锁定 Rust 工具链、NSH、`sccache` 与基准字体：

```bash
# 进入开发环境
nix develop

# 启动桌面端（加载示例工作区）
cd apps/desktop && XCPC_WORKSPACE=../../examples/workspace nsh dev

# 运行全量检查与回归测试
cargo fmt --all -- --check
cargo clippy --workspace --exclude xcpc-desktop --all-targets -- -D warnings
cargo test --workspace --exclude xcpc-desktop
scripts/olymp-regress.sh
cd apps/desktop && nsh check && nsh test

# 本地打包（默认关闭 UPX，如需开启可传 --upx）
scripts/package.sh --target linux
```

</details>

---

## 社区与反馈

- **QQ 用户交流群**：`1134941278`（欢迎交流日常刷题、本地 VP、离线百科、排版与出题体验）
- **问题与建议**：欢迎提交 [GitHub Issue](https://github.com/lihaoze123/xcpc-workstation/issues)，反馈问题时可在桌面端 **「设置 → 关于 → 复制诊断信息」** 一键附带环境信息。

## 致谢与许可证

- 题面默认版式致谢 [`olymp.sty`](https://github.com/GassaFM/olymp.sty/)，预置 CNOI 模板灵感致谢 [`Wallbreaker5th/fuzzy-cnoi-statement`](https://github.com/Wallbreaker5th/fuzzy-cnoi-statement)，评测原语与标准校验器致谢 [`testlib.h`](https://github.com/MikeMirzayanov/testlib)。
- 内置综合题单 `builtin:sfoi-luogu` 改编自 **StudyingFather** 维护的 [`SFOI-Team/luogu-problem-list`](https://github.com/SFOI-Team/luogu-problem-list)（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh) / [SATA](https://github.com/zTrix/sata-license)）。
- 底层能力基于 [Typst](https://typst.app/)、[NSH](https://github.com/longbridge/nsh) 与 [MiTeX](https://github.com/mitex-rs/mitex)；内置离线回退包包含 [CeTZ](https://github.com/cetz-package/cetz)（LGPL-3.0）、[oxifmt](https://github.com/PgBiel/typst-oxifmt)、[Pinit](https://github.com/OrangeX4/typst-pinit)、[Mannot](https://github.com/y-nakagami/mannot) 与 [Tiptoe](https://github.com/Mc-Zen/tiptoe)。
- 本项目采用 [Apache License 2.0](./LICENSE) 开源许可。
