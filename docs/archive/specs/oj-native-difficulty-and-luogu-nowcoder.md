# Spec：插件原生难度与优先级体系（含 Luogu / NowCoder 外部插件支持）

> 状态：已排期（2026-11-30 `/grill-me` 规格与排期对齐，纳入 **Phase 8E**，`v0.8.0-beta.3` → `v0.8.0` 正式版收口）
> 关联文档：[phase-4-training-and-ecosystem.md](./phase-4-training-and-ecosystem.md)、[phase-4d-plugin-sdk-and-ecosystem.md](./phase-4d-plugin-sdk-and-ecosystem.md)、[plugin-development.md](../../plugin-development.md)、[design-system.md](../../design-system.md)

---

## 1. 背景与目标

当前 `oj_source` 插件体系只有内置的 `codeforces` 与 `atcoder`，且底座隐含了「所有 OJ 难度都归一化到 Codeforces 分数体系（`normalizeRating`）」的假设：

1. 接入洛谷（红/橙/黄/绿/蓝/紫/黑 7 档离散难度）或牛客（账号为连续 ACM Rating、题库为星级/分档难度）时，强行换算为 CF 分数既失真又破坏原平台语义。
2. 现有 `SubmissionsTab`、`analytics` 与 `progression` 在缺少 `normalized_rating` 时会直接按 CF 色阶渲染 `raw_rating`（导致洛谷蓝题 `5` 被渲染成灰色数字 `5`）。
3. 外部 `oj_source` 插件在账号输入框提示（例如牛客需填数字 UID）、`verify` 后规范化 Handle 回填、`slug` 前缀等方面仍依赖主仓库硬编码。

本规格确立两项核心改造：

1. **主仓库通用底座**：彻底取消跨平台难度归一化，引入「**声明式原生难度/Rating 色阶** + **类似 z-index 的三层排序/叠放优先级**」解耦架构，并补齐外部 OJ 插件的通用宿主与 UI 能力。
2. **外部插件交付**：在独立插件仓库 `../xcpc-plugins` 中落地 `luogu` 与 `nowcoder` 两款完整能力的 `oj_source` 插件，用户按需安装。

### 明确不做

- 不将 `luogu` 或 `nowcoder` 内置进主仓库 `crates/xcpc-plugin/plugins/`；
- 不提供官方跨平台难度换算公式（移除 `normalizeRating`），不在界面上展示任何伪造的换算分；
- 不把用户自定义的平台/单题优先级写进工作区内容文件（`problem.toml` 等）；
- 不对洛谷 RemoteJudge 题目（`CF...`、`AT_...`、`SP...`、`UVA...`）做跨平台改写或去重。

---

## 2. 交付形态与仓库分工

| 仓库 | 交付内容 |
| :--- | :--- |
| **主仓库**（`2026-11-19-statement`） | `manifest.toml` `[difficulty]` / `[rating]` / `[oj]` 解析与校验；移除 `normalizeRating`；内置 `codeforces`/`atcoder` 迁移到原生 `[difficulty]`；三层优先级（`sync_config.json` + `oj_sync.db`）解析与 CRUD；`xcpc-sync` 分析与热力图/难度趋势改造；桌面端 UI（原生徽章、按平台独立难度趋势、设置页平台默认优先级、单题优先级覆写、`verify` 规范化 Handle 回填）；同步更新 `packages/plugin-sdk`、`docs/plugin-development.md` 与 `website/docs{,-en}/` |
| **外部插件仓库**（`../xcpc-plugins`） | 新增 `plugins/luogu/` 与 `plugins/nowcoder/` 两个独立 `oj_source` 插件（含 `manifest.toml`、`index.js`、离线单测与打包），并登记至 `registry.toml` |

---

## 3. 声明式原生难度、Rating 色阶与优先级（z-index）体系

### 3.1 核心原则：展示口径与比较优先级彻底解耦

- **展示口径（Display）**：永远忠实于所属平台的原生难度标签与配色（如洛谷 `蓝`、`#3498db`；AtCoder 原生分与原生 8 色；CF `1900`；牛客星级）。
- **优先级（Priority / z-index）**：一个纯用于**比较、排序与叠放**的抽象整数权重（`i64`），**永不作为「换算分」展示给用户**。

### 3.2 `manifest.toml` 声明规范

`oj_source` 插件可在 `manifest.toml` 中声明以下三个可选段：

#### 1) `[difficulty]` — 题目难度体系

支持两种 `kind`：

- **`kind = "rating"`**（连续数值分档，如 Codeforces、AtCoder）：
  - `tiers` 按 `min` 升序排列，每个档位包含 `{ min, label, label_en, color }`（可选 `priority` 锚点；未声明时默认单题优先级 `priority = round(raw_rating)`）。
  - 匹配规则：取满足 `raw_rating >= min` 的最高档位（低于首个 `min` 时归入首档）。
- **`kind = "tiers"`**（离散枚举档位，如洛谷 1–7、牛客 1–5 星）：
  - `tiers` 为有序档位列表，每个档位包含 `{ value, label, label_en, color, priority }`。
  - `value` 为整数键值（对应插件上报的 `raw_rating`），`priority` 为该档位的插件默认 z-index 权重。

示例（洛谷）：

```toml
[difficulty]
kind = "tiers"

[[difficulty.tiers]]
value = 1
label = "入门"
label_en = "Beginner"
color = "#fe4c61"
priority = 800

[[difficulty.tiers]]
value = 2
label = "普及-"
label_en = "Basic-"
color = "#f39c11"
priority = 1100

[[difficulty.tiers]]
value = 3
label = "普及/提高-"
label_en = "Basic/Medium-"
color = "#ffc116"
priority = 1400

[[difficulty.tiers]]
value = 4
label = "普及+/提高"
label_en = "Basic+/Medium"
color = "#52c41a"
priority = 1700

[[difficulty.tiers]]
value = 5
label = "提高+/省选-"
label_en = "Medium+/Provincial-"
color = "#3498db"
priority = 2000

[[difficulty.tiers]]
value = 6
label = "省选/NOI-"
label_en = "Provincial/NOI-"
color = "#9d3dcf"
priority = 2300

[[difficulty.tiers]]
value = 7
label = "NOI/NOI+/CTSC"
label_en = "NOI/CTSC"
color = "#0e1d69"
priority = 2700
```

#### 2) `[rating]` — 账号 / 比赛 Rating 色阶（可选）

- 结构与 `[difficulty]` 的 `rating` 分档一致（`tiers = [{ min, label, label_en, color }]`）。
- 用于渲染训练总览的账号 Rating 色点、Rating 历史曲线与段位着色。
- **回退规则**：若插件未声明 `[rating]` 且 `[difficulty].kind == "rating"`，自动复用 `[difficulty]` 作为账号 Rating 色阶（因此 CF、AtCoder 只需写一份 `[difficulty]`；牛客同时写 `[difficulty]`（星级）与 `[rating]`（ACM Rating 色阶）；洛谷无 Elo Rating 则不写 `[rating]`）。

#### 3) `[oj]` — 外部 OJ 通用元信息（可选）

```toml
[oj]
handle_placeholder = "输入数字 UID 或主页链接"
handle_placeholder_en = "Enter numeric UID or profile URL"
slug_prefix = "nc"
```

- `handle_placeholder` / `handle_placeholder_en`：供 `OnboardingEmptyState` 与 `PluginsPane` 账号输入框使用，未声明时回退通用文案。
- `slug_prefix`：供 `SyncEngine::resolve_problem_url` 生成 `suggested_slug` 使用（未声明时回退平台 ID）。

### 3.3 移除 `normalizeRating` 与内置插件迁移

- 从 `OjPluginClient`（`crates/xcpc-plugin/src/oj.rs`）、`SyncEngine`（`crates/xcpc-sync/src/scheduler.rs`）、`packages/plugin-sdk/host.d.ts` 与相关文档中移除 `normalizeRating` 约定及调用。
- `OjSubmission` / `OjProblemDetail` / `oj_sync.db` 以 `raw_rating`（原始数值）为核心字段，不再依赖 `normalized_rating` 派生展示或统计。
- 内置 `codeforces` 与 `atcoder` 的 `manifest.toml` 补齐各自原生 `[difficulty]`：
  - `codeforces`：CF 原生分段（`<1200` 灰、`1200` 绿、`1400` 青、`1600` 蓝、`1900` 紫、`2100` 橙、`2400` 红）
  - `atcoder`：AtCoder 原生分段（`<400` 灰、`400` 棕、`800` 绿、`1200` 青、`1600` 蓝、`2000` 黄、`2400` 橙、`2800` 红），`index.js` 删除 `normalizeRating` 与 CF 换算逻辑。

### 3.4 三层优先级（z-index）解析与存储

对任意题目 `(platform, problem_key, raw_rating)`，其生效优先级 `effective_priority: Option<i64>` 按以下**严格优先级链**计算：

1. **单题用户覆写**（最高优先级）：查询 `<dataDir>/oj_sync.db` 的 `problem_priority_overrides(platform, problem_key)`；
2. **用户平台级覆写**：查询 `<dataDir>/sync_config.json` 的 `difficulty_priorities[platform]`：
   - `kind = "tiers"`：按 `raw_rating` 对应的 `tier_value` 查找用户自定义的 `priority`；
   - `kind = "rating"`：按 `round(raw_rating) + user_offset` 计算（默认 `offset = 0`）；
3. **插件默认优先级**：读取插件 `manifest.toml` 的 `[difficulty]`：
   - `kind = "tiers"`：取匹配档位的 `tier.priority`；
   - `kind = "rating"`：取 `round(raw_rating)`（若档位显式声明了 `priority` 则优先用档位配置）；
   - 未声明 `[difficulty]` 且存在 `raw_rating` 时回退 `round(raw_rating)`；无 `raw_rating` 且无单题覆写时为 `None`。

#### 存储位置（严守不污染内容文件约束）

- **用户平台级覆写** → `<dataDir>/sync_config.json`：
  ```json
  {
    "difficulty_priorities": {
      "luogu": {
        "tiers": { "5": 2100, "6": 2450 }
      },
      "atcoder": {
        "offset": 200
      }
    }
  }
  ```
- **单题覆写** → `<dataDir>/oj_sync.db` 新增表：
  ```sql
  CREATE TABLE IF NOT EXISTS problem_priority_overrides (
      platform TEXT NOT NULL,
      problem_key TEXT NOT NULL,
      priority INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (platform, problem_key)
  );
  ```
- 本地工作区题目若已绑定 `[[source]]`，运行时按 `(source.platform, source.id)` 关联 `problem_priority_overrides`；无外部来源的纯本地题以 `(platform = "local", problem_key = problem_id)` 存取。

### 3.5 对训练看板、分析与交互的影响

| 模块 | 行为规范 |
| :--- | :--- |
| **徽章渲染**（提交列表、题库、题单、成长检查器） | 按所属平台的 `[difficulty]` 渲染原生 `label`（`tiers`）或原生数字（`rating`）+ 原生 `color`；不再用 CF `ratingTier` 兜底其它平台 |
| **跨平台排序与筛选** | 「全部平台」视图按 `effective_priority` 排序；选中单一 `tiers` 平台时筛选器切换为原生档位选择，选中单一 `rating` 平台时显示原生数值区间 |
| **热力图「难度模式」** | 每日从当日所有 AC 中选出 `effective_priority` 最大的一道题（z-index 叠放），格子直接采用**该胜出题目的原生难度颜色**；Tooltip 显示该题的平台、题号与原生难度标签 |
| **难度趋势图** | 按所选平台独立计算（不再跨平台混算）：`rating` 平台展示原生分位趋势（`p75 / p90 / median`）；`tiers` 平台展示原生各档位 AC 数量分布 |
| **平台默认优先级设置** | 在设置 → 插件详情卡片（`PluginsPane`）中，为声明了 `[difficulty]` 的已启用 `oj_source` 插件提供折叠/轻量的「默认优先级」编辑区（`tiers` 调整各档数字、`rating` 调整偏移量，支持一键恢复插件默认） |
| **单题优先级覆写** | 在提交列表行与题目详情/菜单中支持设置或清除该题的优先级数值（存在覆写时给克制的视觉提示，支持一键重置回默认）；同步提供 Core API / CLI / MCP 工具 |
| **账号校验 Handle 回填** | `OnboardingEmptyState` 与 `PluginsPane` 在 `verify` 返回 `{ ok: true, handle }` 时，优先保存规范化后的 `verifyRes.handle`（使粘贴主页 URL 自动提取 UID 的流程一次完成） |

---

## 4. 外部插件规格（`../xcpc-plugins`）

两款插件均置于 `../xcpc-plugins/plugins/{luogu,nowcoder}/`，遵循 `@xcpc-workstation/plugin-sdk` 规范，统一实现完整 v1 `oj_source` 钩子：

- `verify(ctx)`
- `syncAccount(ctx)`（有账号 Rating 时实现）
- `syncSummary(ctx)`
- `syncSubmissions(ctx, cursor)`
- `fetchContests(ctx)`
- `parseProblemUrl(url)`
- `fetchProblem(ctx, id)`

两款插件均声明**单个可选 `cookie` 凭据字段**：

```toml
[[credentials]]
key = "cookie"
label = "Cookie（可选）"
secret = true
placeholder = "粘贴浏览器请求头中的 Cookie 字符串"
```

### 4.1 洛谷插件（`luogu`）

- **Manifest 基础信息**：
  - `id = "luogu"`，`capabilities = ["oj_source"]`
  - `[permissions]`：`domains = ["www.luogu.com.cn"]`，`workspace_read = false`
  - `[oj]`：`handle_placeholder = "输入 UID、用户名或主页链接"`，`slug_prefix = "lg"`
  - `[difficulty]`：`kind = "tiers"`，7 档原生色阶（1 入门/红 → 7 NOI/NOI+/CTSC/黑，见 §3.2 示例），不声明 `[rating]`
- **Handle 规范化**：
  - 支持直接输入数字 UID（如 `1`）、主页 URL（`https://www.luogu.com.cn/user/1`）或用户名（通过 `/api/user/search?keyword=...` 解析 UID）。
  - `verify(ctx)` 返回规范化后的数字 UID（同时校验用户存在性；遇风控/登录墙时返回明确中文提示）。
- **无 Cookie 优雅降级**：
  - 请求优先携带 `x-luogu-type: content-only` / `x-lentille-request: content-only`（必要时解析页面内嵌 `lentille-context` / `_feInjection` JSON）。
  - 未配置 `cookie` 时：
    - `verify`、`syncSummary`（读取公开过题列表 `passedProblems`，直接打通 `builtin:sfoi-luogu` 题单进度）、`fetchContests`（`/contest/list`）、`parseProblemUrl`、`fetchProblem`（标题、难度 0–7、标签、题面 Markdown 与样例）均正常工作；
    - `syncSubmissions` 静默返回 `{ submissions: [], next_cursor: cursor }`，不报错阻断其它同步。
  - 配置 `cookie`（如 `__client_id=...; _uid=...`）后：
    - 解锁 `syncSubmissions`（增量分页拉取 `/record/list?user={uid}&page=...`，以最大 `record.id` 作为 `cursor`）以及私密/受限过题列表；
    - 若已配 Cookie 但服务端返回 401/403/跳转登录，返回明确错误提示用户更新 Cookie。
- **题号规则**：
  - 原样保留洛谷全部题号（`P`、`B`、`CF`、`AT_`、`SP`、`UVA`、`U`、`T`），全部归属 `platform = "luogu"`，不改写、不跨平台去重。
  - `parseProblemUrl` 识别 `https://www.luogu.com.cn/problem/{PID}`（支持带 `?contestId=...`）。
  - 题目难度为 `0`（暂无评定）时 `raw_rating` 置 `null`。

### 4.2 牛客竞赛插件（`nowcoder`）

- **Manifest 基础信息**：
  - `id = "nowcoder"`，`capabilities = ["oj_source"]`
  - `[permissions]`：`domains = ["ac.nowcoder.com"]`，`workspace_read = false`
  - `[oj]`：`handle_placeholder = "输入数字 UID 或个人主页链接"`，`slug_prefix = "nc"`
  - `[difficulty]`：`kind = "tiers"`，题库原生 1–5 星档位（附带默认 `priority`，例如 1★ `900`、2★ `1300`、3★ `1700`、4★ `2100`、5★ `2500`）
  - `[rating]`：牛客 ACM Rating 原生连续色阶（`<1200` 灰、`1200` 绿、`1500` 蓝、`1800` 黄、`2200` 橙、`2600` 红）
- **Handle 规范化**：
  - 接受纯数字 UID（如 `123456`）或个人主页 URL（`https://ac.nowcoder.com/acm/contest/profile/123456` 自动提取数字 UID）；非数字且非主页 URL 时 `verify` 返回明确格式提示。
- **凭据与接口能力**：
  - 默认零凭据通过 `ac.nowcoder.com` 公开页面/JSON 接口完成：
    - `verify`：校验 `/acm/contest/profile/{uid}` 可访问且用户存在，返回规范化 UID；
    - `syncAccount`：解析个人 ACM Rating、最高 Rating、段位与比赛 Rating 历史曲线；
    - `syncSummary`：解析总过题数、提交数与已通过题号集合；
    - `syncSubmissions`：分页拉取个人提交记录（按提交 ID / 时间戳增量推进 `cursor`），映射标准 Verdict（`AC/WA/TLE/MLE/RE/CE/PE/OTHER`）；
    - `fetchContests`：拉取 `/acm/contest/vip-index` 近期公开赛与系列赛；
    - `parseProblemUrl` & `fetchProblem`：支持练习题 `https://ac.nowcoder.com/acm/problem/{id}` 与比赛题 `https://ac.nowcoder.com/acm/contest/{cid}/{idx}`，解析标题、星级难度、标签、题面与样例。
  - 配置可选 `cookie` 后，自动附带请求头，用于访问需要登录态的比赛题面或受限提交记录。

### 4.3 测试与发布要求

- 两款插件在 `../xcpc-plugins` 中均须配备基于离线 HTML/JSON Fixture 的单元测试，覆盖：`verify`（含 URL 提取与错误态）、`syncAccount`/`syncSummary`、`syncSubmissions`（含无 Cookie 降级、增量 cursor 与 Cookie 失效错误）、`fetchContests`、`parseProblemUrl` 与 `fetchProblem`。
- 打包为 ZIP 并登记到 `../xcpc-plugins/registry.toml` 与 `index.json`。

---

## 5. 分阶段落地计划与验收清单（Phase 8E）

> 排期归属：**Phase 8E**（`v0.8.0-beta.2` 之后），拆分为 **8E-1 → 8E-2 → 8E-3** 三步推进；8E-2 收口升级 `@xcpc-workstation/plugin-sdk` 至 **`v0.4.0`** 并切出 **`v0.8.0-beta.3`**；8E-3 完成 `luogu` 与 `nowcoder` 两款外部插件实机联调后，同步发布 `xcpc-plugins` 与主仓库 **`v0.8.0` 正式版**。

### 8E-1：Core / CLI / MCP 底座与内置插件迁移（`2026-11-19-statement`）

1. **`xcpc-plugin`**：
   - `manifest.rs` 新增 `[difficulty]`、`[rating]`、`[oj]` 结构、解析、校验与导出投影；
   - `oj.rs` 与 `manager.rs`（脚手架与 `xcpc plugin check`）移除 `normalize_rating` / `normalizeRating`；
   - 更新内置 `codeforces` 与 `atcoder` 的 `manifest.toml` 与 `atcoder/index.js`。
2. **`xcpc-sync`**：
   - `config.rs` 新增 `difficulty_priorities` 配置及原子读写；
   - `db.rs` 新增 `problem_priority_overrides` 表与 CRUD；
   - 新增统一的 `effective_priority` 解析器与平台原生难度查询；
   - `scheduler.rs` / `ingest.rs` 移除 `normalizeRating` 调用，读取插件 `[oj].slug_prefix`；
   - `analytics.rs` / `progression.rs` 切换为原生难度 + `effective_priority` 排序/热力图 z-index 叠放 + 按平台独立的难度趋势/档位分布。
3. **`xcpc-app` / `xcpc-mcp`**：
   - 暴露平台默认优先级与单题优先级覆写的 Core API、CLI 命令与 MCP 工具，跑通全量 Rust 单测与集成测试。

### 8E-2：桌面端 UI、SDK `v0.4.0` 与文档收口（完成后切 `v0.8.0-beta.3`）

1. **桌面端 UI（`apps/desktop`）**：
   - `RatingBadge` / `SubmissionsTab` / `OverviewTab` / 热力图 / 筛选器 / 题库 / 题单 / 成长检查器接入插件 `[difficulty]` 与 `[rating]`；
   - `OnboardingEmptyState` 与 `PluginsPane` 接入 `[oj].handle_placeholder`、`verifyRes.handle` 规范化回填与平台默认优先级配置；
   - 提交列表与题目详情支持单题优先级覆写与一键重置。
2. **SDK 与文档同步**：
   - `@xcpc-workstation/plugin-sdk` 升级至 **`v0.4.0`**，同步更新 `packages/plugin-sdk/{manifest.schema.json,host.d.ts,README.md}`；
   - 更新 `docs/plugin-development.md` 与双语文档站 `website/docs/`、`website/docs-en/`；
   - 通过全量本地门禁（`cargo fmt`、`cargo clippy`、`cargo test`、`nsh check && nsh test`、`python3 scripts/check-plugin-docs.py`），切出 `v0.8.0-beta.3`。

### 8E-3：外部插件落地与双仓联调验收（同步转正 `v0.8.0`）

1. **先实现 `plugins/luogu/`**（`manifest.toml`、`index.js`、离线 Fixture 单测），实机验证 `tiers` 难度体系、无 Cookie 降级与 `builtin:sfoi-luogu` 题单自动点亮；
2. **再实现 `plugins/nowcoder/`**（`manifest.toml`、`index.js`、离线 Fixture 单测），实机验证 `tiers` 题库难度 + `[rating]` 账号色阶双段模式与主页 URL UID 回填；
3. 更新 `../xcpc-plugins/registry.toml`、`../xcpc-plugins/README.md` 与 `xcpc-plugin-sdk.tgz`（`v0.4.0`）并通过仓库校验脚本；两款插件全部端到端验收通过后，同步发布 `xcpc-plugins` 与主仓库 **`v0.8.0` 正式版**。
