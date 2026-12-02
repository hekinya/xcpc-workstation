# Spec：个人训练成长体系——算法技能树与里程碑成就

> 状态：已确认并正式排期（**Phase 8**，目标 `v0.8.0`，按 `8A → 8B → 8C` 推进，在 `v0.7.1` 闭环后启动；2026-11-29 `/grill-me` 确认）
> 后续演进：Phase 8C 题单体系、统一 0–100 熟练度模型（移除「精通」改称「熟练」）、题目级下一步推荐及基于 StudyingFather 洛谷综合题单重构的默认技能树见 [phase-8c-problem-sheets-and-proficiency.md](./phase-8c-problem-sheets-and-proficiency.md)（2026-11-30 `/grill-me` 确认）。
> 关联文档：[product.md](../../product.md)、[architecture.md](../../architecture.md)、[design-system.md](../../design-system.md)、[phase-4-training-and-ecosystem.md](./phase-4-training-and-ecosystem.md)、[phase-5-living-trd.md](./phase-5-living-trd.md)、[plugin-api-v2-templates-and-capabilities.md](./plugin-api-v2-templates-and-capabilities.md)

---

## 1. 背景、定位与设计原则

Phase 4B 的训练看板已经提供了高密度的量化视图（双模式热力图、Rating 曲线、P75/P90 有效难度趋势与标签短板），但在长期个人训练中仍有两处明显体验缺口：

1. **缺乏结构化的算法知识版图**：扁平的标签柱状图难以回答「我的知识体系卡在哪个层级」「哪些前置已就绪、下一步该攻克什么细分算法」「对应算法是否已有通过验证的板子」；
2. **缺乏持续的里程碑正反馈**：单纯的数字统计偏冷静，缺少能将刷题积累、难度突破、赛后补题、写题解与验证板子串成个人成长轨迹的趣味激励。

本规格定义面向个人训练的 **「成长（Progression）」体系**，在延续 XCPC Workstation 精密极简工具气质的前提下，提供「细粒度算法技能树 + 里程碑成就」双轨能力。

### 核心设计原则

1. **双轨合一**：**算法技能树**回答「知识广度、攻克深度与下一步方向」，**里程碑成就**提供「阶段高光与克制趣味反馈」。
2. **训练为主、修炼闭环**：核心数据来自外部 OJ 同步（`<dataDir>/oj_sync.db`）与工作区训练日志（`training/logs.jsonl`），轻量联动工作区个人修炼产物——**题解（`problems/*/editorial.md`）**与**已验证算法模板（`snippets/`）**，不掺入出题验题、比赛排版/定稿等创作者行为。
3. **自动归因为主 + 轻量手动补录**：针对 Codeforces 仅提供粗标签、AtCoder 无标签的客观现实，64 节点细粒度图谱默认通过中英文标签别名与模板标签自动归因，同时允许用户手动标记节点状态以平滑覆盖历史积累，并在视觉与数据上严格区分「实绩」与「自评」。
4. **三级统一声明式 Schema**：内置精校图谱、外部纯声明式插件包（零 JS、免信任弹窗，对齐 Phase 7A `Template` 插件模式）与工作区可选自定义文件共享同一套 TOML Schema 与声明式成就规则引擎。
5. **不污染内容文件 & Core-First**：严守「训练状态永不写入 `problem.toml`」约束；所有计算与状态写入落在 Rust Core，桌面 GUI、`xcpc --json` 与 `xcpc mcp` 共用同一实现。

### 明确不做（Less is More）

- 不做全局 RPG 经验值（XP）、人物等级数值体系或数值膨胀；
- 不做桌面端可视化拖拽式技能树编辑器（自定义走 TOML 文件或插件包）；
- 不为技能树/成就插件开放 QuickJS 脚本评估钩子；
- 不做社交排行榜、好友对比或年度分享海报生成；
- 不把出题、验题、编排或定稿比赛等创作者指标混入训练成长体系；
- 不在初次同步或后台自动同步时弹窗轰炸，不做礼花/粒子动画。

---

## 2. 数据来源、归属与存储布局

### 2.1 数据输入源（全量历史派生）

成长体系属于累计长期进度，**始终基于全量历史数据计算**，不受「总览」页 `30d / 90d / year` 时间窗口筛选影响：

| 输入源 | 用途 |
| :--- | :--- |
| `<dataDir>/oj_sync.db` | 跨平台去重 AC、逐条提交记录（含 verdict / 语言 / 提交时间 / 比赛内与赛后状态）、统一换算难度、Rating 历史与参赛场次 |
| `training/logs.jsonl` | 工作区题目状态打卡（`ac` / `upsolved` / `attempted`）与独立手工练题记录（含自定义标签与难度） |
| `problems/<slug>/problem.toml` & `editorial.md` | 题库自定义细粒度标签补全、非空题解数量统计与节点关联题解 |
| `snippets/<slug>/snippet.toml` & 验证报告 | 已通过验证（`verified == true`）的算法模板及其标签，提供技能树加分与成就统计 |

### 2.2 分层存储与 Git 边界

严格遵循现有「工作区进 Git、全局共享放 `<dataDir>`、永不写入 `problem.toml`」的三层归属：

```text
<workspace>/
├── workspace.toml                  # training = false 时隐藏整个训练与成长空间
└── training/
    ├── logs.jsonl                  # 既有训练日志（不变）
    ├── progression.toml            # 可选（进 Git）：预设选择、自定义节点/别名、自定义声明式成就
    └── skill-states.toml           # 可选（进 Git，原子写入）：手动节点状态补录

<dataDir>/
├── plugins/<plugin-id>/            # 全局共享：纯声明式 training_pack 插件包
└── oj_sync.db                      # 全局缓存（不进 Git）：新增 training_achievement_seen 本地已阅游标表
```

- **`training/skill-states.toml`**（仅当用户显式设置过至少一个手动状态时按需创建，清除后可保持为空或删除键，原子写入）：

```toml
# 仅记录非自动（auto）的节点手动覆盖：learning | mastered
[states]
dsu-rb = "mastered"
bbst = "learning"
dp-mono = "mastered"
```

- **`oj_sync.db` 新增本地已阅游标表**（纯本地 UI 状态，绝不写入工作区避免 Git 噪音；删库重建时按「首次初始化静默标记全部历史已达成为已阅」处理，永不误轰炸）：

```sql
CREATE TABLE IF NOT EXISTS training_achievement_seen (
    workspace_key TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    seen_tier INTEGER NOT NULL,
    notified_at INTEGER NOT NULL,
    PRIMARY KEY (workspace_key, achievement_id)
);
```

---

## 3. 算法技能树模型与默认 XCPC 109 节点图谱

### 3.1 内置默认图谱（`builtin:xcpc-default`，9 大领域共 109 节点）

> 已于 `v0.8.0` 扩展并落地于 `crates/xcpc-domain/src/progression_builtin.rs`：共 9 大领域（`intro` 6、`basic` 14、`ds` 18、`graph` 13、`tree` 9、`dp` 15、`math` 18、`string` 9、`geo` 7 = **109 节点**），采用三档节点熟练度阈值（T1 入门：熟练 `2@1100 / 3`、精通 `4@1400 / 6@1200`；T2 默认：熟练 `3@1600 / 5`、精通 `6@1900 / 10@1600`；T3 进阶：熟练 `2@1900 / 3`、精通 `4@2200 / 5@2000`），并维持全部 32 个 Codeforces 粗标签严格隔离。下方保留原 64 节点初版基线清单供追溯。

> 2026-11-30：`col` 字段已删除，画布按前置关系自动分层（[phase-8d](./phase-8d-progression-ui-polish.md) §3.1）；下表 `col` 列仅作初版追溯。

默认图谱面向 XCPC 竞赛体系，按 **7 个大领域 × 自左向右 4 层深度（`col = 0..3`，基础 → 进阶 → 高阶）** 组织，每域 5–12 个节点，确保单域在一屏横向 DAG 画布内清晰可读：

| 领域 (`domain_id`) | 节点数 | 节点清单（`id` · 名称 · `col` · 前置 `prereqs`） |
| :--- | :---: | :--- |
| **基础与思维** (`basic`) | 9 | `greedy` 贪心与反悔贪心 (0, `[]`) · `bsearch` 二分与三分 (0, `[]`) · `twoptr` 双指针与滑动窗口 (0, `[]`) · `prefix-diff` 前缀和与差分 (0, `[]`) · `constructive` 构造算法 (1, `[greedy]`) · `dnc` 分治思想 (1, `[bsearch]`) · `bitmask` 位运算与线性基 (1, `[]`) · `mitm` 折半搜索 (2, `[bsearch, bitmask]`) · `dsu-on-tree` 启发式合并 (2, `[dnc]`) |
| **数据结构** (`ds`) | 12 | `dsu` 并查集 (0, `[]`) · `bit` 树状数组 (0, `[]`) · `st` ST 表 (0, `[]`) · `dsu-rb` 可撤销并查集 (1, `[dsu]`) · `segtree` 线段树 (1, `[bit]`) · `sweep` 扫描线 (1, `[bit, st]`) · `hjt` 主席树 / 动态开点 (2, `[segtree]`) · `seg-merge` 线段树合并 (2, `[segtree]`) · `bbst` 平衡树 (2, `[segtree]`) · `mo` 分块与莫队 (2, `[bit]`) · `cdq` CDQ 分治 (3, `[hjt, bit]`) · `lct` Link-Cut Tree (3, `[bbst, seg-merge]`) |
| **图论与树** (`graph`) | 11 | `bfs-topo` 遍历与拓扑排序 (0, `[]`) · `sp` 最短路 (1, `[bfs-topo]`) · `mst` 最小生成树 (1, `[bfs-topo]`) · `lca` 最近公共祖先 (1, `[bfs-topo]`) · `scc` 强连通 / 双连通 (2, `[sp]`) · `hld` 树链剖分 (2, `[lca]`) · `tree-dia` 直径与重心 (2, `[lca]`) · `2sat` 2-SAT (3, `[scc]`) · `flow` 最大流与费用流 (3, `[sp, scc]`) · `centroid` 点分治 (3, `[tree-dia]`) · `vtree` 虚树 (3, `[lca, hld]`) |
| **动态规划** (`dp`) | 11 | `dp-basic` 线性与背包 DP (0, `[]`) · `dp-interval` 区间 DP (1, `[dp-basic]`) · `dp-tree` 树形 DP (1, `[dp-basic]`) · `dp-bitmask` 状压 DP (1, `[dp-basic]`) · `dp-digit` 数位 DP (2, `[dp-basic]`) · `dp-prob` 概率与期望 DP (2, `[dp-tree, dp-interval]`) · `dp-mono` 单调队列优化 (2, `[dp-basic]`) · `dp-reroot` 换根 DP (2, `[dp-tree]`) · `dp-cht` 斜率优化 CHT (3, `[dp-mono]`) · `dp-dnc` 决策单调性 (3, `[dp-mono]`) · `dp-ddp` 动态 DP (3, `[dp-tree]`) |
| **数学与数论** (`math`) | 9 | `gcd` GCD 与扩展欧几里得 (0, `[]`) · `sieve` 素数筛与分解 (0, `[]`) · `comb` 组合计数与逆元 (1, `[gcd]`) · `ie` 容斥原理 (1, `[comb]`) · `game` 博弈论与 SG (1, `[]`) · `mat` 矩阵快速幂 (2, `[comb]`) · `mobius` 莫比乌斯反演 (2, `[sieve, ie]`) · `bsgs-crt` CRT / 原根与 BSGS (2, `[gcd, sieve]`) · `ntt` FFT / NTT 多项式 (3, `[comb, mat]`) |
| **字符串** (`string`) | 7 | `hash` 字符串哈希 (0, `[]`) · `kmp` KMP 与 Z 函数 (0, `[]`) · `trie` Trie 字典树 (0, `[]`) · `manacher` Manacher (1, `[hash]`) · `acam` AC 自动机 (1, `[kmp, trie]`) · `sa` 后缀数组 SA (2, `[hash, kmp]`) · `sam` 后缀自动机 SAM (2, `[kmp, acam]`) |
| **计算几何** (`geo`) | 5 | `vec` 向量与基础几何 (0, `[]`) · `convex` 凸包 (1, `[vec]`) · `calipers` 旋转卡壳 (2, `[convex]`) · `halfplane` 半平面交 (2, `[convex]`) · `circle-geo` 圆交与反演 (2, `[vec]`) |

### 3.2 标签归因、模板联动与聚合不变量

1. **标签规范化匹配**：所有标签在匹配前执行规范化（trim、小写、空白与 `_` 统一为 `-`），每个节点内置一组精确的中英文别名列表（`tags`，如 `hld` 对应 `["hld", "heavy-light-decomposition", "树链剖分", "树剖"]`）。
2. **粗标签隔离原则**：Codeforces 的粗粒度官方标签（如 `dp`、`data structures`、`graphs`、`trees`、`strings`、`math`、`number theory`、`geometry`、`flows`、`fft`、`2-sat`、`dsu`、`binary search`、`two pointers`、`greedy`、`constructive algorithms`、`games`、`probabilities`、`matrices`、`hashing`、`bitmasks`、`divide and conquer`、`meet-in-the-middle`、`shortest paths`、`dfs and similar`、`chinese remainder theorem`、`string suffix structures`）仅映射到其语义直接对应的主干节点（例如 `dp` → `dp-basic`，`data structures` → `segtree`，`flows` → `flow`，`fft` → `ntt`，`2-sat` → `2sat`），**绝不向下扩散污染细子节点**。
3. **单向汇总不变量**：单道已 AC / `upsolved` 题目按题去重后归因到全部命中的节点；大领域覆盖率由域内各节点去重汇总，**绝不反向从父节点向子节点虚增过题数**。
4. **模板联动（加分制、不硬卡死）**：扫描工作区 `snippets/` 中 `verified == true` 的算法模板，按其 `tags` 与 `slug` 匹配节点：
   - 命中至少 1 份已验证模板时，节点在画布与检查器中亮起专属代码徽标（`</>`），并在熟练度计算中提供 `+2` 等效题数加分（即使当前匹配过题为 `0`，也可直接点亮「入门」）；
   - **不作为「精通」的硬门槛**，保证贪心、构造、数学推导、博弈论等天然无需模板的知识点依然可以凭实绩升至「精通」。

### 3.3 5 档熟练度判定与软前置语义

每个节点派生以下 5 档熟练度之一（`effective_solves = solves + (verified_snippets > 0 ? 2 : 0)`）：

| 档位 (`level`) | 展示名 | 判定条件（实绩自动推导，支持节点覆写阈值） | 画布刻度 |
| :--- | :--- | :--- | :---: |
| `untouched` | 未触及 | `solves == 0` 且无已验证模板，且未手动标记 | `○○○` |
| `learning` | 攻克中 | 用户手动标为 `learning` | 琥珀状态点 |
| `novice` | 入门 | `solves >= 1` 或 `verified_snippets >= 1` | `●○○` |
| `proficient` | 熟练 | `(effective_solves >= 5 && max_rating >= 1900)` 或 `effective_solves >= 8` | `●●○` |
| `mastered` | 精通 | `(effective_solves >= 12 && max_rating >= 2100)` 或 `(effective_solves >= 20 && max_rating >= 1900)` | `●●●` + 实绩菱标 |

- **手动补录覆盖规则**：
  - `manual = "learning"`：强制展示为 `learning`（保留下方真实 `solves / max_rating` 供参考）；
  - `manual = "mastered"`：当自动推导未达 `mastered` 时，展示为 `mastered` 且 `self_assessed = true`（画布以中性强调边 + 空心自评圆点/勾与实绩清晰区分）；一旦后续真实过题满足 `mastered` 条件，自动升级为 `self_assessed = false` 的实绩精通；
  - `manual = "auto"`（默认，删除对应键）：完全按实绩计算。
- **软前置与「推荐下一步」**：
  - 前置依赖边仅作路线指引，**绝不阻止**任何节点凭真实过题或模板点亮；
  - 节点满足 `level == untouched` 且 `prereqs` 全部处于 `novice / proficient / mastered`（含自评已掌握）时，标记 `recommended_next = true`，在画布与检查器中优先推荐。

---

## 4. 里程碑成就系统与声明式规则引擎

### 4.1 内置成就清单（精选 40 项：18 阶梯实绩 + 14 显式高光 + 8 隐藏彩蛋）

> 已于 `v0.8.0` 扩展至 **40 项内置双语声明式成就**（18 阶梯 + 14 高光 + 8 隐藏，完整定义见 `crates/xcpc-domain/src/progression_builtin.rs`；`skill-coverage` 阈值调整为 `[15, 35, 65, 95]`，`skill-mastery` 调整为 `[5, 15, 30, 55]`），由 **24 种声明式 `metric` 原语**驱动。下方保留首批 18 项核心基线表供参考。

文案遵循极客克制风格（无感叹号、不浮夸、不拟人）：

#### A. 阶梯实绩勋章（4 阶：铜 I / 银 II / 金 III / 满阶 IV）

| ID | 名称 | 指标说明 | 4 阶阈值 |
| :--- | :--- | :--- | :--- |
| `ac-volume` | 千题之路 | 跨平台合并去重 AC 总数 | `50 / 200 / 500 / 1000` |
| `rating-peak` | 破壁者 | 个人独立 AC 最高统一难度 | `1600 / 1900 / 2200 / 2600` |
| `high-rated-count` | 硬仗行者 | 攻克 `≥ 2000` 难度题数量 | `5 / 20 / 50 / 150` |
| `streak` | 日拱一卒 | 历史最长连续每日 AC 天数 | `7 / 14 / 30 / 100` |
| `skill-coverage` | 全栈版图 | 当前技能树已点亮节点数（入门及以上） | `10 / 25 / 45 / 60` |
| `skill-mastery` | 登堂入室 | 当前技能树实绩「精通」节点数 | `3 / 8 / 16 / 30` |
| `contest-count` | 沙场点兵 | 跨平台有 Rating 记录的参赛总场次 | `5 / 20 / 50 / 100` |
| `upsolve-volume` | 亡羊补牢 | 累计标记或判定为赛后补题（`upsolved`）数量 | `5 / 20 / 50 / 120` |
| `editorial-volume` | 笔耕不辍 | 工作区非空题解（`editorial.md`）篇数 | `5 / 15 / 40 / 100` |
| `snippet-verified` | 可验证武器库 | 工作区已通过验证的算法模板（`snippets/`）数量 | `3 / 6 / 10 / 15` |

#### B. 显式高光彩蛋（单阶）

| ID | 名称 | 达成条件 | 展示阶位 |
| :--- | :--- | :--- | :---: |
| `one-shot-2000` | 一发入魂 | 无前置错误提交，单发直接 AC 一道 `≥ 2000` 难度题 | IV |
| `comeback-5` | 绝境翻盘 | 同一道题经历 `≥ 5` 次非 AC 提交后最终调通 AC | III |
| `contest-revenge` | 赛后复仇 | 赛时提交未过的题目在赛后 7 天内成功补题 AC | II |
| `domain-complete` | 独当一面 | 技能树任意一个大领域全部节点均已点亮（实绩） | IV |
| `multi-platform` | 双线作战 | 在至少 2 个不同 OJ 平台各有 `≥ 20` 道去重 AC | II |

#### C. 隐藏彩蛋（解锁前显示 `？？？` 与克制模糊提示）

| ID | 解锁后名称 | 锁定态提示 | 真实触发条件 | 展示阶位 |
| :--- | :--- | :--- | :--- | :---: |
| `midnight-ac` | 深夜微光 | 在沉默的凌晨完成一次通过提交 | 本地时间 `01:00 – 05:00` 之间 AC 一道 `≥ 1800` 题 | IV |
| `polyglot` | 多语种通吃 | 尝试跳出常用语言，用不同工具解题 | 使用 `≥ 3` 种规范化编程语言（如 C++ / Rust / Python / Java）取得 AC | III |
| `daily-surge` | 火力全开 | 在某一天保持长时间高强度专注 | 单个自然日内去重 AC `≥ 10` 题 | III |

### 4.2 声明式成就规则 DSL

内置成就、插件成就包与工作区自定义成就共享同一套纯声明式规则（无任意代码执行，由 Rust Core 确定性求值）：

```toml
[[achievements]]
id = "custom-dp-master"
title = "DP 专项突破"
description = "攻克 ≥2000 的动态规划题目"
icon = "layers"                     # 宿主页内预设线性图标名白名单
kind = "tiered"                     # tiered | highlight | hidden
hidden_hint = ""                    # 仅 hidden 生效
tiers = [5, 15, 30, 60]
unit = "题"

[achievements.rule]
metric = "ac_count"                 # 见下方白名单原语
min_rating = 2000                   # 可选过滤条件
tags = ["dp", "动态规划"]             # 可选：任意命中其一
```

支持的声明式 `metric` 原语白名单（共 24 种）：
- **累计计数与峰值类**：`ac_count`（支持 `min_rating`、`tags`、`platform`、`domain_id`、`upsolved_only`）、`max_solved_rating`（支持 `tags`、`platform`）、`longest_streak_days`、`contest_count`（支持 `platform`）、`editorial_count`、`verified_snippet_count`、`skill_lit_count`（支持 `domain_id`）、`skill_mastered_count`、`distinct_languages`、`distinct_platforms`（支持 `min_ac_per_platform`）、`max_daily_ac`、`max_contest_rating`（支持 `platform`）、`max_rating_gain`（支持 `platform`）、`longest_rating_gain_streak`（支持 `platform`）、`longest_clean_ac_streak`、`max_monthly_active_days`；
- **事件匹配类**（返回首个匹配事件与触发题目）：`one_shot_ac`（`min_rating`）、`comeback_ac`（`min_failed_attempts`、`min_rating`）、`post_contest_upsolve`（`within_days`）、`local_hour_ac`（`hour_start`、`hour_end`、`min_rating`）、`domain_fully_lit`（可选 `domain_id`，缺省为任意大域）、`in_contest_ac`（`min_rating`）、`all_domains_lit`、`domain_fully_mastered`（可选 `domain_id`）。

### 4.3 真实达成日期回溯算法

- Core 将全部 AC / 提交事件按时间戳升序遍历一次，精确记录每个阶梯成就**首次跨过第 $k$ 阶阈值**的日期，以及每个事件型成就**首次触发**的日期与对应题目标识（`trigger_label`，如 `CF 1984D · 2100`）；
- 工作区产物类成就（`editorial_count` / `verified_snippet_count`）以对应文件修改时间或验收报告时间戳回溯；
- 保证结果 100% 确定性且可重复计算，无需维护易损坏的增量计数器。

### 4.4 解锁反馈与防轰炸协议

1. **首次初始化零轰炸**：当某工作区在 `training_achievement_seen` 中尚无记录时，Core 将当前已解锁的全部成就与最高阶位静默写入游标，**不弹任何 Toast、不亮红点**。
2. **后台静默同步不打扰**：启动时自动同步或文件监听后台刷新若产生新解锁，仅更新成就页的「新解锁」高亮与顶栏 `5pt` 圆点，**不弹 Toast**。
3. **主动操作单槽克制 Toast**：仅当用户主动触发以下动作之一并检测到 `current_tier > seen_tier` 时：
   - 点击「同步」按钮完成同步；
   - 通过「记一题」提交本地训练日志；
   - 在模板库运行并验收通过一份算法模板；
   将本次所有新增解锁合并为**单条**右下角克制 Toast（1 项时显示「`解锁成就：深夜微光 · 查看`」，多项时显示「`新解锁 2 项成就 · 查看`」），复用 `docs/design-system.md` §6.5 单槽 Toast 机制，绝不堆叠。点击「查看」直达「成长 → 成就」并清除未阅游标。

---

## 5. 统一 TOML Schema 与纯声明式插件扩展（`xcpc-plugin`）

### 5.1 新增纯声明式插件能力：`TrainingPack`

完全对齐 Phase 7A 的 `PluginCapability::Template` 模式：

- 在 `crates/xcpc-plugin/src/manifest.rs` 新增枚举值 `PluginCapability::TrainingPack`（`capabilities = ["training_pack"]`）；
- 当插件仅声明 `training_pack`（或与 `template` 组合）且不含脚本能力时，**无需提供 `index.js`**，且未声明 `domains / credentials / workspace_read / workspace_write` 时**免触发 `pending_trust` 信任弹窗**；
- 宿主在加载阶段强制执行安全护栏：仅解析插件目录内的 UTF-8 TOML 文件（拒绝路径穿越与符号链接逃逸），单包总文件大小 `≤ 2 MiB`、单棵技能树 `≤ 256` 节点、`≤ 16` 领域、单包 `≤ 128` 成就，并对 `prereqs` 执行拓扑排序环检测（有环直接报结构化校验错误并跳过加载）。

### 5.2 `manifest.toml` 与资源包 Schema

```toml
# <plugin>/manifest.toml
id = "oi-noip-pack"
name = "OI / NOIP 成长预设包"
version = "0.1.0"
description = "面向普及与提高组的精简算法技能树与阶段成就"
capabilities = ["training_pack"]

[[skill_trees]]
id = "noip"                             # 唯一标识，引用名 plugin:oi-noip-pack/noip
name = "OI / NOIP 精简图谱"
mode = "preset"                         # "preset"（独立可切换预设）| "overlay"（叠加到默认树）
entry = "trees/noip.toml"

[[achievement_packs]]
id = "noip-milestones"
name = "NOIP 里程碑"
entry = "achievements/noip.toml"
```

技能树 TOML（插件包与工作区 `training/progression.toml` 共用同一结构）：

```toml
# training/progression.toml（工作区可选自定义）
preset = "builtin:xcpc-default"         # 或 "plugin:oi-noip-pack/noip"

# 为已有节点追加标签别名（叠加，不覆盖内置别名）
[tag_aliases]
hld = ["重链剖分", "shupou"]
dp-cht = ["李超线段树", "slope-trick"]

# 追加自定义细分节点（或指定同名 id 覆写展示名与阈值）
[[nodes]]
id = "matroid-intersection"
domain = "graph"
name = "拟阵交"
prereqs = ["flow"]
tags = ["matroid", "matroid-intersection", "拟阵交"]

# 可选：自定义声明式成就
[[achievements]]
id = "my-summer-sprint"
title = "暑期冲刺"
description = "攻克 ≥2100 难度题达到目标"
icon = "flame"
kind = "tiered"
tiers = [10, 25, 50, 100]
unit = "题"
[achievements.rule]
metric = "ac_count"
min_rating = 2100
```

### 5.3 三级合并优先级与失效降级

1. **基础树选择**：按 `training/progression.toml` 中的 `preset`（默认 `builtin:xcpc-default`）加载基础技能树；若引用的插件预设已禁用或卸载，自动安全回退至 `builtin:xcpc-default` 并在返回数据中附带温和提示（绝不崩溃或清空 `training/skill-states.toml`）。
2. **叠加顺序**：`基础树` → `已启用插件的 overlay 树与成就包（按插件 ID 字典序确定性叠加）` → `工作区 training/progression.toml`。
3. **CLI 脚手架同步**：`xcpc plugin init <dir> --kind training-pack` 生成最小可验证示例；`xcpc plugin check` 校验 TOML Schema、DAG 无环、图标白名单与规则原语合法性。

---

## 6. 桌面端视觉与交互规格

> 2026-11-30 修订：本节的总览摘要条、技能树三栏、节点卡、图例、检查器、铜阶配色与提醒圆点已由 [phase-8d-progression-ui-polish.md](./phase-8d-progression-ui-polish.md) 收敛修订，冲突处以 8D 为准。

本节规格已通过交互原型验证定稿，严格遵守 `docs/design-system.md` 的 Token 体系（浅/深双主题一致、不写字面量色值、数字一律 `tabular-nums`、文案克制零技术名词）。

### 6.1 信息架构与总览联动

- **训练 52pt 顶栏**：左侧下划线 Tab 扩展为 5 项：`总览` | `成长` | `比赛日历` | `提交` | `题解`；存在未阅新解锁成就时，「成长」Tab 右上角亮 `5pt` 品牌鸭青蓝圆点。
- **「成长」右侧工具栏**：分段控件 `[ 技能树 | 成就 ]`；仅在「技能树」视图且存在超过 1 个可用预设时展示紧凑预设下拉框；复用现有「同步」图标按钮与「记一题」主按钮。
- **「总览」成长摘要条**：在「概览带」与「近 12 个月热力图」之间插入一条约 `48px` 高的极薄单行卡片（与热力图同宽 `1120px`）：
  - 左：`技能树 28 / 64` + `4px` 鸭青蓝进度条（点击进技能树）；
  - 中：`推荐下一步` + 1 个可点击知识点胶囊（点击直达对应大域并选中该节点）；
  - 右：`成就 15 / 32` + 最近解锁的 1 枚微型六边形徽记与标题（点击进成就墙）。

### 6.2 「成长 → 技能树」：零抖动三栏精密分栏

三栏共享同一块 `--bg-surface` 内嵌面板，栏间仅用 `1px --border-subtle` 细实线分隔（对齐出版工作室骨架）：

1. **左栏（`188px` 领域轨）**：
   - 顶部紧凑「全域进度」块（已点亮计数、`4px` 进度条、`精通 / 熟练 / 入门` 精简计数）；
   - 下方 7 个算法大领域列表，每项显示名称、推荐下一步 `5pt` 指示点、`已点亮/总数` 与 `3px` 进度条，选中行用 `--bg-selected`。
2. **中栏（点阵蓝图 DAG 画布）**：
   - 舞台底色复用 `--bg-paper-stage` + `20px` 极淡点阵网格；
   - **自左向右横向分层布局**（基础 → 进阶 → 高阶），平滑三次贝塞尔连线：未点亮为淡灰 `1.35px`，已打通路径为品牌鸭青蓝 `1.75px`，通往「推荐下一步」为柔和鸭青蓝虚线 `4 4`；
   - 顶部左上角极简图例胶囊（入门 / 熟练 / 精通 / 攻克中），底部居中悬浮毛玻璃缩放胶囊 HUD（`[ - | 100% | + | 适配 ]`，对齐预览画布 HUD）；
   - **拖拽平移与滚轮缩放全程纯 GPU `transform`**（Compositor-First，零每帧重排）；
   - **悬停脉络联动（`140ms`）**：悬停任意节点时，沿 DAG 双向高亮其完整上游前置链与下游解锁链，无关节点与连线淡化至 `opacity: 0.28 / 0.14`。
3. **右栏（`296px` 零抖动固定检查器，窗口过窄时自动转为浮层抽屉）**：
   - **未选中节点时**：展示当前领域覆盖概览（已点亮、已验模板）与可点击的「推荐下一步」卡片列表；
   - **选中节点后（零画布重排，`Esc` 返回概览）**：节点名与当前档位徽章、`[ 自动 | 攻克中 | 已掌握 ]` 手动状态分段、匹配过题与最高难度及下一档差距提示、前置路径快捷跳转胶囊、关联已验证模板卡（可直达模板库）、近期匹配过题列表（标出已有题解，支持一键钻取至「提交」页筛选）。

### 6.3 技能树节点卡片规范（全包围阶梯描边）

> 设计确认：放弃左侧 3px 强调竖条（易与左侧接入的贝塞尔曲线冲突且偏看板卡片），统一采用**全包围阶梯描边**，保持 `8px` 对称圆角与纯净 `--bg-surface` 表面底。

- **尺寸与排版**：`178 × 64px`，圆角 `8px`，对称内边距 `px-3 py-2`：
  - 第一行：节点名（`13px 600`）+ 右侧微型标识（已验证模板 `</>` 线性图标、自评空心勾、或实绩精通 `6px` 菱形点）；
  - 第二行：左下 3 格熟练度刻度点（`6px` 圆点；攻克中改为琥珀圆点 + `攻克中`）+ 右下 `tabular-nums` 精简实绩（`N 题` + 带 `5px` CF 段位色点的最高难度；无过题时留净不写 `0 题`，推荐下一步时仅在右下角标 `下一步`）。
- **全包围描边层次**：
  - `未触及`：`1px solid --border-subtle` + 轻度退后背景；
  - `推荐下一步`：`1.25px dashed` 柔和鸭青蓝；
  - `攻克中`：`1.25px solid` 柔和琥珀色；
  - `入门`：`1px solid` 浅鸭青蓝；
  - `熟练`：`1.25px solid` 品牌鸭青蓝；
  - `精通（实绩）`：`1.5px solid` 深鸭青蓝 + 极淡同色 `1px` 内描边；
  - `已掌握（自评）`：`1px solid --border-strong` + 空心刻度圆点；
  - `选中态`：`border-style: solid` + 品牌鸭青蓝外圈 `2px` 聚焦环。

### 6.4 「成长 → 成就」：精密几何徽记 + 一卡多阶网格

- **布局**：单页型 `1120px` 居中，2–3 列响应式规整卡片网格（`12px` 圆角、`1px --border-subtle` + 极轻环境阴影）；顶部一行仅保留 `已解锁 X / Y` 与筛选分段 `[ 全部 | 已解锁 | 进行中 | 彩蛋 ]`。
- **六边形精密线性徽记（`42×42px`，恒定 `1.5px` 视觉线宽）**：
  - `未解锁`：中性淡灰虚线六边形 + 低透明度线稿；
  - `铜 I`：低饱和暖青铜（浅 `#B45309` / 暗 `#D97706`）；
  - `银 II`：冷钛银（浅 `#64748B` / 暗 `#CBD5E1`）；
  - `金 III`：克制琥珀金（浅 `#B8860B` / 暗 `#FACC15`）；
  - `满阶 IV`：**品牌鸭青蓝实线双圈六边形**（浅 `#0B6989` / 暗 `#22D3EE`）。
- **一卡多阶**：同一阶梯指标合并为 1 张卡，底部用 **4 段等分进度槽** 展示当前阶位与下一阶进度（`tabular-nums`）+ 最近达成日期；
- **隐藏彩蛋**：解锁前呈淡灰虚线六边形 + `?` 符号 + 标题 `？？？` + 极短模糊提示；解锁后显露完整名称、说明、触发题目与达成日期。

### 6.5 动效与无障碍

- 缩放与平移全程纯合成器 `transform`；悬停脉络高亮 `140ms`；
- 手动切换节点状态或首次打开成就页查看「新解锁」徽章时，执行**一次性低幅度描边微光（`240ms`）+ 温润弹簧刻度到位（`200ms`，`ζ = 0.86–0.90`）**；
- 全量响应 `prefers-reduced-motion`（直达终态），不做礼花、粒子或持续呼吸动画；
- 所有新增文案同步维护 `apps/desktop/src/ui/i18n/` 中英双语词条。

---

## 7. Core API、CLI 与 MCP 契约

### 7.1 Crate 职责划分

| Crate | 新增 / 扩展内容 |
| :--- | :--- |
| `xcpc-domain` | 技能树、成就、声明式规则、手动状态（`progression.toml` / `skill-states.toml`）的领域模型、TOML 校验、DAG 环检测与 64 节点默认图谱数据 |
| `xcpc-plugin` | `PluginCapability::TrainingPack`、`manifest.toml` 解析、`training_pack` 声明式资源加载与护栏校验、`xcpc plugin init --kind training-pack` / `check` |
| `xcpc-sync` | `analytics::progression` 计算引擎（标签规范化与归因、模板联动、5 档熟练度推导、推荐下一步、声明式成就求值与时间回溯、本地 `training_achievement_seen` 游标管理） |
| `xcpc-app` | 统一协调层：`get_training_progression`、`set_skill_node_status`、`mark_achievements_seen` 与主动操作后的增量新解锁检测 |
| `xcpc-mcp` | 新增 CLI 子命令与 MCP 工具（严格遵守 `--read-only`） |
| `apps/desktop` | NSH Bridge 命令暴露、`TrainingView`「成长」子 Tab、三栏蓝图 DAG 组件、成就墙、总览 48px 摘要条与单槽 Toast 联动 |

### 7.2 CLI 与 MCP 接口

- **CLI**：
  - `xcpc training progression [--preset <id>] [--json]`：输出完整技能树派生状态（含全域进度、各领域、64+ 节点掌握度/关联模板/匹配题、推荐下一步）与全部成就进度/达成日期；
  - `xcpc training skill-set <node_id> <auto|learning|mastered> [--json]`：原子写入 `training/skill-states.toml` 并返回更新后的节点派生状态（受 `--read-only` 拦截）。
- **MCP（`xcpc-mcp`）**：
  - `get_training_progression`（只读）：返回结构化技能树掌握度、当前「攻克中」节点、「推荐下一步」列表与临近解锁成就，供 AI Agent 诊断训练短板与规划刷题；
  - `set_skill_status`（写，受 `--read-only` 拦截）：设置或清除指定节点的手动状态。

### 7.3 性能目标

- 10,000 条提交 + 500 道题库题 + 50 份模板 + 64 节点全量派生计算耗时 `< 15ms`（Release）；
- 桌面端 DAG 画布缩放/平移与悬停脉络高亮保持 60/120fps，点选节点零布局抖动。

---

## 8. 分步实施计划（Phase 8A / 8B / 8C）与验收清单

### Phase 8A：Core 引擎、默认 64 节点图谱与 CLI / MCP

1. 在 `xcpc-domain` 落地统一 TOML Schema、DAG 环检测、内置 64 节点图谱与 18 项内置声明式成就定义；
2. 在 `xcpc-sync` 实现归因引擎、模板验证联动、5 档熟练度计算、软前置推荐下一步、声明式成就求值器、真实达成日期回溯以及 `training_achievement_seen` 游标表；
3. 实现 `training/progression.toml` 读取与 `training/skill-states.toml` 原子读写；
4. 在 `xcpc-app` 与 `xcpc-mcp` 落地 CLI（`xcpc training progression` / `skill-set`）与 MCP 工具（`get_training_progression` / `set_skill_status`），补齐完整单元测试与集成测试。

### Phase 8B：桌面端「成长」界面与总览联动（完成后可切 `v0.8.0-beta.1` 实机验收）

1. `TrainingView` 顶栏新增「成长」Tab（含 `5pt` 未阅红点）及 `[ 技能树 | 成就 ]` 分段与预设选择器；
2. 实现零抖动三栏「技能树」视图（左 188px 领域轨 + 中点阵蓝图横向 DAG 画布 + 右 296px 固定检查器，含全包围阶梯描边节点、GPU 平移缩放、悬浮 HUD、140ms 脉络高亮、手动状态即时切换与「查看提交」钻取）；
3. 实现「成就」精密六边形一卡多阶网格（含筛选、隐藏彩蛋翻面、一次性描边微光）；
4. 在 `OverviewTab` 加入 `48px` 极薄「成长摘要条」，接入主动同步 / 记一题 / 模板验收后的单槽右下角合并 Toast，补全中英双语 i18n 与 `*.test.tsx` 测试。

### Phase 8C：纯声明式 `TrainingPack` 插件生态与文档收口（转正 `v0.8.0`）

1. 在 `xcpc-plugin` 新增 `PluginCapability::TrainingPack`（免 `index.js`、无敏感权限免 `pending_trust` 信任门、体量与无环护栏），打通 `preset` 切换与 `overlay` 叠加及失效安全回退；
2. 扩展 `xcpc plugin init --kind training-pack`、`xcpc plugin check` 与 `xcpc plugin pack`；仓库内以脚手架与集成测试完成闭环验收，不在主仓额外维护示例包；
3. `@xcpc-workstation/plugin-sdk` 增量升级至 `v0.3.1`（仅 `manifest.schema.json` 与文档增量），同步更新 `docs/plugin-development.md`、`packages/plugin-sdk/README.md`、`website/docs/` 与 `website/docs-en/`（通过 `python3 scripts/check-plugin-docs.py` 与双语 Zensical 构建检查）。

### 验收清单

- **数据准确性**：CF 粗标签不污染细子节点；细子节点与已验证 `snippets/` 正确归因并加分；手动标「已掌握」在实绩未达标时清晰区分自评、达标后自动转实绩精通；`problem.toml` 零改动；
- **时间回溯与零轰炸**：导入 1,000+ 条历史提交首次打开不弹 Toast 且历史达成日期精确；主动同步/记一题/验板子新解锁成就正确触发单槽合并 Toast 与一次性高光；
- **插件安全**：纯声明式 `training_pack` 插件无 JS、免信任弹窗，非法环状依赖或越权路径被 Core 拒绝；禁用插件预设后自动安全回退默认图谱；
- **界面与质量门禁**：浅/深双主题下全包围节点描边、六边形徽记与总览摘要条对比度清晰、零 1px 布局抖动，`training = false` 时彻底隐藏；本地全量 `cargo fmt`、`cargo clippy`、`cargo test`、`nsh check`、`nsh test` 与插件文档检查全部通过。
