# XCPC 原生标准题包（打包导出与导入）

> **状态**：已落地（归档）
> **范围**：在 `crates/xcpc-packages` 中补齐 XCPC Workstation 自有原生标准题包（`.xcpc.zip`）的无损打包导出与导入还原能力，覆盖单题与整场比赛，并统一接入 CLI、MCP 与桌面端。

---

## 1. 背景与定位

目前 `xcpc-packages` 已支持 **Polygon ZIP 导入** 与 **DOMjudge / Hydro 最小集合导出**，但缺少项目自身标准格式的无损打包与还原闭环：

- DOMjudge / Hydro 导出面向在线评测，严格剔除 `generators/`、`solutions/`、`validator.cpp`、`editorial.md` 与自测，且要求先通过严格验题并依赖预生成数据，无法用于题目交接、备份或跨工作区迁移。
- 缺少原生打包能力时，用户在跨工作区分享单题或整场比赛时只能手工压缩目录或共享整座 Git 仓库。

### 核心原则

1. **纯源码包（对齐 SSOT）**：只打包工作区源文件，不包含 `build/` 预生成测试数据、PDF 构建产物或训练状态（`training/logs.jsonl`、`oj_sync.db`），体积小且导入后可直接编辑与本地构建。
2. **单题 + 整场完整覆盖**：支持单题打包、多题批量打包与整场比赛打包（含 `contest.toml`、比赛专属模板/资源、全部引用题目，以及已冻结比赛的 `snapshot/`）。
3. **无门禁限制**：纯出版题、草稿题、未验题均可直接打包，不要求通过 `--strict` 验题。
4. **标准 ZIP + 可读目录**：采用标准 `.zip` 容器与极薄的顶层清单 `xcpc-package.toml`，解压后目录结构与工作区约定完全一致，无专有二进制封装。
5. **同一套 Core 驱动**：所有打包、校验、格式探测与导入逻辑集中在 `crates/xcpc-packages`，由 CLI、MCP 和桌面端共享。

---

## 2. 包格式规范（Format v1）

默认推荐文件名为 `<slug>.xcpc.zip`（单题）或 `<contest_id>.xcpc.zip`（整场）；导入时接受任意 `.zip` 文件名，通过包内 `xcpc-package.toml` 识别。

### 2.1 清单文件 `xcpc-package.toml`

位于 ZIP 根目录（兼容单层包装目录），采用 TOML 格式，解析时忽略未知字段以便向后演进：

```toml
format_version = 1
kind = "problem"                       # "problem" | "contest"
id = "two-sum"                         # 原始题目 slug 或比赛 ID
title = "Two Sum"                      # 单题取 problem.title，整场取 contest.name
exported_at = "2026-12-03T06:30:00Z"   # UTC RFC3339 时间戳
exporter_version = "0.7.0"             # xcpc-packages crate 版本
```

整场包（`kind = "contest"`）额外包含引用题目的有序列表（供预览与校验，导入仍以 `contest.toml` 为事实源）：

```toml
problems = ["two-sum", "seg-beats"]
```

- 导入时校验 `format_version == 1`；若遇到更高版本，返回 `PackageError::Unsupported` 并提示升级客户端。

### 2.2 单题包目录布局（`kind = "problem"`）

```text
xcpc-package.toml
problem/
  problem.toml
  statement.md              # 或 statement.zh.md / statement.en.md
  editorial.md              # 若存在
  samples/                  # 若存在
  assets/                   # 若存在
  generators/               # 若存在
  solutions/                # 若存在
  tests/                    # 若存在（含手写测试与 validator/checker 自测）
  grader/                   # 若存在
  validator.cpp             # 若存在
  checker.cpp               # 若存在
  interactor.cpp            # 若存在
  ...                       # problems/<slug>/ 下其余工作区源文件
```

### 2.3 整场包目录布局（`kind = "contest"`）

```text
xcpc-package.toml
contest/
  contest.toml
  template.typ              # 若存在比赛专属模板
  assets/                   # 若存在比赛专属资源
  snapshot/                 # 若比赛已冻结且存在 snapshot/，原样保留
problems/
  <slug-1>/
    problem.toml
    ...
  <slug-2>/
    ...
```

### 2.4 整场打包边界规则

- **未冻结比赛**：校验 `contest.toml` 引用的每道题目都在工作区存在（缺失则报错中止），全部打包至 `problems/<slug>/`。
- **已冻结比赛**：原样打包 `contests/<id>/snapshot/`（保留冻结时的完整归档物，含固化源文件与快照 PDF）。若某道在 `contest.toml` 中引用的题目仍在题库中存在，则一并打包至 `problems/<slug>/`；若该题已被原工作区删除（仅存于快照中），跳过其 `problems/<slug>/` 并输出结构化警告 `missing_referenced_problem`，不阻断打包。
- **工作区级自定义模板**：若比赛未自带 `contests/<id>/template.typ`，且 `contest.toml` 指定的 `template` 不是内置预设名（`olymp-classic` / `cnoi-classic` / `minimal`），不自动打包工作区全局 `templates/`（避免导入时污染目标工作区全局模板），而是输出结构化警告 `external_workspace_template` 提示接收方确认模板存在。

### 2.5 文件过滤与安全边界

- **拒绝符号链接**：遍历待打包目录时遇到任意符号链接，直接拒绝并返回明确错误（与 `duplicate_problem` 保持一致），防止越界泄露宿主机文件。
- **忽略垃圾文件**：自动跳过 `.DS_Store`、`Thumbs.db`、`__MACOSX`、`*.swp`、`*~`。
- **确定性写入**：ZIP 条目按规范化相对路径字典序写入，经 `AtomicZipWriter`（临时文件 + rename）落盘，绝不留半成品。
- **解压防护**：导入全程复用 `SafeZipContents`，强制执行 Zip Slip 检查、符号链接拒绝、默认 512 MiB 解压总字节上限与 8192 条目上限（支持选项覆写）。

---

## 3. 导入与冲突规则

### 3.1 格式自动识别

在 `xcpc-packages` 中提供 `detect_archive_kind(zip_path) -> Result<DetectedArchiveKind>`（`Xcpc` / `Polygon` / `Unknown`）：

- 仅读取 ZIP 中央目录条目名（不解压正文），兼容单层包装目录；
- 存在 `xcpc-package.toml` → `Xcpc`；
- 存在 `problem.xml` 或 `contest.xml` → `Polygon`；
- 其余 → `Unknown`。

供桌面端统一导入入口自动路由，避免界面出现多个并列的「导入 ZIP」按钮。

### 3.2 单题导入

1. 目标 slug：优先使用 `opts.target_id`，否则取 `manifest.id`；使用 `xcpc_domain::validate_id` 校验合法性。
2. 冲突拒绝：若 `problems/<slug>/` 已存在，直接返回 `PackageError::TargetExists { kind: "problem", id }`，绝不静默覆盖。
3. 内容校验：校验 `problem/problem.toml` 存在且可反序列化为 `ProblemMeta`。
4. 分组覆写：若传入 `opts.group`，在落盘前用 `toml_edit` 更新 `problem.toml` 的 `group` 字段（保留未知字段与注释）。
5. 原子落盘：写入工作区临时目录，全部文件写出后原子 rename 到 `problems/<slug>/`。

### 3.3 整场导入

1. 目标比赛 ID：优先使用 `opts.target_id`，否则取 `manifest.id`；校验合法性且 `contests/<id>/` 不存在。
2. 内容校验：校验 `contest/contest.toml` 存在且可反序列化为 `ContestMeta`；校验所有 `problems/<slug>/problem.toml` 合法。
3. 子题冲突预检：在写入任何文件前，预检包内所有 `problems/<slug>/` 是否与目标工作区冲突；任意一道冲突即直接拒绝整场导入并返回 `TargetExists`，不留半成品（不做隐式重命名或跳过）。
4. 分组规则：与 `import_polygon` 对齐——显式传入 `opts.group` 时归入该分组；否则若 `no_auto_group == false`，按比赛名称自动归入分组。
5. 冻结与归档状态：原样保留 `contest.toml` 中的 `frozen`、`archived` 与 `snapshot/`。
6. 原子落盘：先落盘各子题目录，再落盘比赛目录（失败时清理本次已创建的临时目录）；受 `--read-only` 严格拦截。

---

## 4. 模块与接口设计

### 4.1 Core（`crates/xcpc-packages`）

新增 `crates/xcpc-packages/src/xcpc.rs`，在 `lib.rs` 导出：

- **类型**（`types.rs`）：
  - `XcpcPackageKind`（`Problem` / `Contest`）
  - `XcpcPackageManifest`
  - `DetectedArchiveKind`（`Xcpc` / `Polygon` / `Unknown`）
  - `ExportXcpcOptions`（`output_path: PathBuf`）
  - `ExportXcpcArtifact`（`kind`、`id`、`zip_path`、`files_count`、`problems_count`、`size_bytes`）
  - `ExportXcpcResult`（`artifacts: Vec<ExportXcpcArtifact>`、`warnings: Vec<PackageWarning>`）
  - `ImportXcpcOptions`（`target_id`、`group`、`no_auto_group`、`max_uncompressed_bytes`、`max_entry_count`）
  - `ImportXcpcResult`（`kind`、`contest_id`、`group`、`problems: Vec<ImportedProblemSummary>`、`warnings: Vec<PackageWarning>`）
- **函数**：
  - `detect_archive_kind(zip_path: &Path) -> Result<DetectedArchiveKind>`
  - `export_xcpc_package(ws: &Workspace, target: &ExportTarget, opts: &ExportXcpcOptions) -> Result<ExportXcpcResult>`
  - `export_xcpc_packages_batch(ws: &Workspace, ids: &[String], output_dir: &Path, cancel: Option<Arc<AtomicBool>>, on_event: Option<&mut dyn FnMut(BatchExportEvent)>) -> Result<BatchExportXcpcResult>`（或复用批量导出事件结构）
  - `import_xcpc_package(ws: &Workspace, zip_path: &Path, opts: &ImportXcpcOptions) -> Result<ImportXcpcResult>`

同时修正 `PackageError::InvalidArchive` 的中文提示文案（去掉仅指向 Polygon ZIP 的措辞，改为通用「压缩包格式无效或已损坏」）。

### 4.2 CLI（`crates/xcpc-mcp/src/main.rs`）

复用现有 `xcpc export` / `xcpc import` 命令体系，不新增顶层命令：

```bash
# 单题打包（默认输出 build/<slug>.xcpc.zip）
xcpc export xcpc problem <slug> [-o <path.zip|dir>] [--json]

# 整场打包（默认输出 build/<contest_id>.xcpc.zip）
xcpc export xcpc contest <contest_id> [-o <path.zip|dir>] [--json]

# 多题批量打包（默认输出 build/batch-xcpc-<YYYYMMDD-HHMMSS>/<slug>.xcpc.zip）
xcpc export xcpc problems <id1> <id2> ... [-o <dir>] [--json]

# 导入 XCPC 原生题包
xcpc import xcpc <file.zip> [--id <target_id>] [--group <group>] [--no-auto-group] [--json]
```

- 导出在 `--read-only` 工作区允许执行（与 `domjudge`/`hydro` 一致，写目标路径不修改工作区内容）；
- 导入在 `--read-only` 工作区直接拒绝。

### 4.3 MCP（`crates/xcpc-mcp/src/mcp.rs`）

新增两个工具，遵循现有安全边界（输出路径限制在工作区内，导入受 `--read-only` 限制）：

1. **`export_xcpc_package`**：
   - 参数：`target`（`"problem"` | `"contest"`）+ `id`，或 `ids`（批量题目数组）；可选 `output`（工作区内相对路径，默认 `build/<id>.xcpc.zip` 或 `build/batch-xcpc-<ts>/`）。
   - 返回：`artifacts`（路径、文件数、大小）与 `warnings`。
2. **`import_xcpc_package`**：
   - 参数：`zip_path`、`target_id`（可选）、`group`（可选）、`no_auto_group`（可选）。
   - 返回：`kind`、`contest_id`、`group`、`problems`、`warnings`。

### 4.4 桌面端（`apps/desktop`）

遵循文案克制与「做减法」原则，不堆砌重复按钮：

- **导出入口**：
  - 出版工作室导出分体菜单与 `Cmd+K` 命令面板增加「导出 XCPC 题包 / Export XCPC Package」（单题与整场均可用），弹出保存对话框（默认 `<id>.xcpc.zip`），完成后以既有右下角 Toast 反馈结果并支持在文件管理器中定位。
- **导入入口（统一自动识别）**：
  - 题库与比赛顶栏既有「导入 Polygon」入口升级为统一的「导入题包 / Import Package」（`Cmd+K` 保留搜索关键词 `xcpc` / `polygon` / `zip`）。
  - 选择 `.zip` 后调用 Core `detect_archive_kind` 自动分发至 `import_xcpc_package` 或 `import_polygon`；若无法识别则给出明确错误提示。

---

## 5. 验收与测试计划

1. **单元测试（`crates/xcpc-packages`）**：
   - 单题导出 → 导入往返（Round-trip）：验证 `problem.toml`（含未知字段）、双语题面、`editorial.md`、`samples/`、`assets/`、`generators/`、`solutions/`、`tests/`、`checker.cpp`、`validator.cpp`、`interactor.cpp`、`grader/` 逐字节一致。
   - 整场导出 → 导入往返：验证 `contest.toml`（含元数据覆写与模板选项）、比赛专属 `template.typ` / `assets/`、全部子题完整还原；验证已冻结比赛含 `snapshot/` 的完整还原及「快照中引用题已被原工作区删除」时的降级 warning。
   - 安全与异常用例：符号链接拒绝、垃圾文件过滤、Zip Slip 拒绝、超出解压上限拒绝、未知 `format_version` 拒绝、slug 冲突（单题与整场任意子题冲突）拒绝且不留半成品、`--id` 与 `--group` 覆盖、`detect_archive_kind` 准确区分 XCPC / Polygon / Unknown（含单层包装目录）。
2. **CLI 与 MCP 集成测试（`crates/xcpc-mcp`）**：
   - `xcpc export xcpc problem|contest|problems` 与 `xcpc import xcpc` 的正常、`--json`、`--read-only` 行为；
   - MCP `export_xcpc_package` 与 `import_xcpc_package` 的 schema、结果结构与安全边界校验。
3. **桌面端与文档同步**：
   - 桌面端 `nsh check && nsh test` 通过；
   - 落地后同步更新 [docs/product.md](../../product.md)（§6 赛事包与 OJ 生态表）与 `website/docs/`、`website/docs-en/` 对应页面，并将本规格归档至 `docs/archive/specs/`。
