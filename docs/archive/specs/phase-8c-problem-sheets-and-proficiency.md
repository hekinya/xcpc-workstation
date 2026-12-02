# Spec：Phase 8C — 题单体系、统一熟练度模型与 SFOI 技能树重构

> 状态：已实现（2026-11-30 `/grill-me` 深度对齐，归属 Phase 8 演进）
> 2026-11-30 修订：界面与布局部分（§5 推荐输出形态、§7 桌面端交互）已由 [phase-8d-progression-ui-polish.md](./phase-8d-progression-ui-polish.md) 收敛修订，冲突处以 8D 为准；`col` 字段已删除，DAG 改为按前置关系自动分层。
> 关联文档：[training-progression-skill-tree-and-achievements.md](./training-progression-skill-tree-and-achievements.md)、[product.md](../../product.md)、[architecture.md](../../architecture.md)、[design-system.md](../../design-system.md)、[plugin-development.md](../../plugin-development.md)

---

## 1. 背景、问题诊断与核心原则

Phase 8 初版落地了「算法技能树 + 里程碑成就」双轨体系，但在实际训练场景中暴露出三个结构性短板：

1. **纯 Rating 门槛不具备跨平台普适性**：原 5 档判定高度依赖 Codeforces Rating 门槛（如 `max_rating >= 1900`）。然而洛谷、校赛、QOJ、Gym 与原创题往往没有统一 Rating 或难以准确映射，导致大量有效训练难以准确推动技能树升级。
2. **「推荐下一步」停留在知识点层面，缺少可执行抓手**：技能树只能提示「下一步可以学线段树」，却无法直接给出「接下来做哪几道具体题目」，训练闭环断裂。
3. **术语过重**：「精通（Mastered）」在算法竞赛语境下语义过满（正如「没有人能真正精通 C++」），最高档位改为 **「熟练（Proficient）」** 更克制、更贴合真实训练状态。

本规格在 Phase 8 成长体系中引入 **「题单（Problem Sheet）」** 一等公民，以 **统一 0–100 熟练度模型** 取代纯 Rating 门槛，并以 **StudyingFather** 维护的洛谷综合题单为基础重构内置默认题单与技能树，形成「技能树导航 → 题单具体题目 → 过题/模板累积熟练度 → 里程碑成就」的完整训练闭环。

### 核心设计原则

1. **三层统一题单**：内置题单 + `training_pack` 插件声明式提供 + 工作区 `training/sheets/*.toml` 共享同一套 TOML Schema 与 AC 匹配引擎，零 JS、免信任弹窗。
2. **零 Rating 依赖的统一熟练度模型**：所有节点统一为 `0–100` 熟练度；绑定题单章节的节点由章节必做/选做完成度直接驱动，未绑定或跨平台刷题则走标签熟练度路径，两者共存取较高值。
3. **双向绑定、低摩擦复用**：主推在题单章节声明 `skill_nodes = ["..."]`（复用默认技能树零改动），同时支持技能节点声明 `sheet_sections = ["sheet/sec"]`，引擎合并为双向索引。
4. **严格遵守开源内容许可与署名**：内置题单基于 **StudyingFather** 整理维护的 [luogu-problem-list](https://github.com/SFOI-Team/luogu-problem-list)（v2.0），衍生数据独立存放、清晰标注 **CC BY-SA 4.0 + SATA** 许可与 **StudyingFather** 署名及原站链接，不与主程序源码混写。
5. **不污染内容文件 & Core-First**：题单完成状态依然在运行时由 `oj_sync.db` 与 `training/logs.jsonl` 派生，绝不写入 `problem.toml` 或修改题单定义文件；全部计算与写入落在 Rust Core，GUI / CLI / MCP 共用。

### 明确不做（Less is More）

- 不做远程在线题单同步爬虫或自动抓取洛谷网页题面（用户通过外链跳转原题，AC 状态由已安装的 OJ 插件同步或本地一键记为 AC 提供）；
- 不做桌面端复杂拖拽重排/富文本题单编辑器（桌面端仅提供轻量级「新建工作区题单 / 添加章节与题目」表单，批量编排通过 TOML / 插件 / CLI / MCP 完成）；
- 不保留旧版 `mastered` 枚举或旧版 `skill_mastered_count` 指标的兼容别名（项目尚未正式发布，全栈干净重命名）。

---

## 2. 题单（Problem Sheet）数据模型与三层来源

### 2.1 分层存储与加载优先级

```text
内置数据（crates/xcpc-domain/data/）
  └── sfoi-luogu-sheet.toml         # builtin:sfoi-luogu（独立 CC BY-SA 4.0 + SATA 许可文件头）

<dataDir>/plugins/<plugin-id>/
  ├── plugin.toml                   # capabilities = ["training_pack"] + [[problem_sheets]]
  └── sheets/<name>.toml            # 插件声明式题单

<workspace>/training/
  ├── progression.toml              # 可选：preset、disabled_sheets、自定义节点/成就
  ├── skill-states.toml             # 可选：手动节点覆盖（learning | proficient）
  ├── logs.jsonl                    # 既有训练日志（题单快捷「记为 AC」直接追加写入此处）
  └── sheets/
      └── <sheet-id>.toml           # 工作区自建/定制题单（进 Git，原子写入）
```

**三层合并规则**：
1. **底层**：内置题单 `builtin:sfoi-luogu`（若 `training/progression.toml` 中 `disabled_sheets` 包含其 ID，则隐藏且不参与熟练度/推荐/成就计算）。
2. **中层**：所有已启用的 `training_pack` 插件声明的 `[[problem_sheets]]`（按 `plugin_id` 字典序确定性加载；ID 与内置相同时覆写内置）。
3. **顶层**：工作区 `training/sheets/*.toml`（按文件名排序加载；ID 相同时覆写插件/内置题单，并在 UI 标注来源为「工作区」且可编辑）。

### 2.2 题单 TOML Schema（`ProblemSheetDef`）

```toml
id = "xcpc-dp-sprint"
name = { zh = "动态规划专项突破", en = "DP Sprint Sheet" }
description = { zh = "覆盖线性、背包、区间与树形 DP 的精选训练题单。", en = "Curated DP problems across linear, knapsack, interval, and tree DP." }

# 可选：来源署名与许可（内置题单与衍生插件强烈推荐填写，UI 底部自动展示）
[attribution]
author = "StudyingFather"
license = "CC BY-SA 4.0 + SATA"
source_url = "https://github.com/SFOI-Team/luogu-problem-list"
homepage_url = "https://studyingfather.com/archives/841"
notice = { zh = "本题单改编自 StudyingFather 维护的洛谷综合题单，遵循 CC BY-SA 4.0 及 SATA 协议共享。", en = "Adapted from StudyingFather's Luogu Problem List under CC BY-SA 4.0 & SATA." }

[[sections]]
id = "linear-dp"
name = { zh = "线性动态规划", en = "Linear DP" }
description = { zh = "从基础状态设计到经典 LIS / LCS 变体。", en = "Classic linear state transitions." }
# 绑定技能树节点 ID（推荐声明方向，复用默认技能树无需改树定义）
skill_nodes = ["dp-linear"]

  [[sections.items]]
  # 方式 A：外部 OJ 题目（platform + problem_key）
  platform = "luogu"
  problem_key = "P1020"
  title = "P1020 导弹拦截"
  url = "https://www.luogu.com.cn/problem/P1020"
  # rating = 1400            # 完全可选，无 rating 不影响题单熟练度
  required = true            # 默认 true；false 表示选做/进阶题
  note = { zh = "Dilworth 定理 + 二分优化 LIS", en = "Dilworth's theorem + binary-searched LIS" }

  [[sections.items]]
  # 方式 B：工作区本地题库题目（problem_id）
  problem_id = "my-custom-dp"
  required = false
  note = "校内集训自命题补充"
```

### 2.3 校验约束（Core 层强制执行）

- 单份题单 ID 匹配 `^[a-z0-9][a-z0-9:_-]{0,63}$`；同一题单内 `section.id` 唯一；
- 单条 `item` 必须至少提供 `(platform + problem_key)` 或 `problem_id` 之一（两者同时提供时均可用于匹配 AC）；
- 单份题单最多 `256` 个章节、总计最多 `2000` 道条目；所有 `training_pack` 插件总包体积上限维持 `2 MiB`（`MAX_TRAINING_PACK_BYTES`）；
- `url` 仅允许 `http://` 或 `https://` scheme，防止非法协议注入；
- `skill_nodes` 引用不存在的节点 ID 时不报错中断加载（容忍切换技能树预设），在校验报告中发出 warning 并忽略无效绑定。

### 2.4 AC 状态派生与快捷打卡规则

每道题单条目在运行时与以下三处数据源自动匹配（任一命中即判为已 AC）：

1. **外部 OJ 同步库（`<dataDir>/oj_sync.db`）**：按规范化后的 `(platform, problem_key)` 精确匹配已 AC 提交记录，并记录最早 AC 时间 `solved_at`（供成就时间线回溯）。
2. **工作区本地题库（`problems/<slug>/`）**：
   - 若条目指定了 `problem_id`，直接关联该题并合并其训练状态（含该题 `[[source]]` 在 `oj_sync.db` 中的 AC 记录及 `training/logs.jsonl`）；
   - 若条目为外部 OJ 题，通过工作区题目的 `[[source]]` 反查是否已被收入本地题库，命中时直接提供 `library_problem_id` 与 `has_editorial` 标记。
3. **本地训练日志（`training/logs.jsonl`）**：
   - 匹配 `status in ("ac", "upsolved")` 且 `(platform, problem_key)` 或 `problem_id` 一致的记录；
   - 用户在题单页或技能树 Inspector 点击「记为 AC」时，Core 向 `training/logs.jsonl` 追加一条独立练题记录（携带 `platform`、`problem_key`、`title`、`url`、`status = "ac"`），无需先将题目收入 `problems/` 目录；点击「撤销」则写入对应 `clear` 记录。

---

## 3. 技能等级重塑与统一 0–100 熟练度模型

### 3.1 5 级命名全栈重塑（移除「精通」）

> 8E-UI 修订：`familiar` 中文展示名由「掌握」改为「熟悉」（入门 / 熟悉 / 熟练）；推断与自评节点全局计为熟练，详见 [phase-8e-ui-convergence.md](./phase-8e-ui-convergence.md) §2。

项目尚未正式发布，枚举、配置键、API 字段与 UI 文案全栈统一更新，不留历史包袱：

| 枚举 (`MasteryLevel`) | 中文展示名 | 英文展示名 | 熟练度参考区间 | 画布刻度 |
| :--- | :--- | :--- | :---: | :---: |
| `untouched` | 未接触 | Untouched | `0`（无记录） | `○○○` |
| `learning` | 学习中 | Learning | 手工标记 | 琥珀状态点 |
| `novice` | 入门 | Novice | `1–49`（或 ≥1 题/模板） | `●○○` |
| `familiar` | 熟悉 | Familiar | `50–84` | `●●○` |
| `proficient` | 熟练 | Proficient | `85–100` | `●●●` + 实绩菱标 |

- 手工状态覆盖 `SkillManualStatus` 同步更新为：`auto` | `learning` | `proficient`（`training/skill-states.toml` 中的值同步改为 `learning` / `proficient`）。
- 汇总字段同步更新：`mastered_nodes` → `proficient_nodes`，`proven_mastered_nodes` → `proven_proficient_nodes`，原有中间档 `proficient_nodes` → `familiar_nodes`。

### 3.2 双向绑定解析

- 题单章节 `section.skill_nodes: Vec<String>` 与技能节点 `node.sheet_sections: Vec<String>`（格式 `"<sheet_id>/<section_id>"`）在引擎解析阶段合并去重，生成每个技能节点关联的绑定章节列表 `bound_sections` 以及每个章节关联的技能节点列表。

### 3.3 统一 0–100 熟练度计算规则

每个节点同时计算以下两条路径（存在时），最终实绩熟练度取较高值：`proficiency = max(sheet_proficiency, tag_proficiency)`，封顶 `100`，并记录主导来源 `proficiency_source: "sheet" | "tags" | "snippet" | "none"`。

#### 路径 A：题单章节路径（零 Rating 依赖，有绑定章节时生效）

将节点所有绑定章节内的题目按 `(platform, problem_key) / problem_id` 去重汇总为集合 $S$，拆分为必做集合 $R$（`required == true`）与选做集合 $O$（`required == false`）：

- **基础章节分 $P_{\text{sheet}}$**：
  - 若同时存在必做题与选做题（$|R| > 0$ 且 $|O| > 0$）：
    $$P_{\text{sheet}} = \text{round}\left(75 \times \frac{|R_{\text{ac}}|}{|R|} + 25 \times \frac{|O_{\text{ac}}|}{|O|}\right)$$
  - 若全部为必做题（$|O| = 0, |R| > 0$）：
    $$P_{\text{sheet}} = \text{round}\left(100 \times \frac{|R_{\text{ac}}|}{|R|}\right)$$
  - 若全部为选做题（$|R| = 0, |O| > 0$）：
    $$P_{\text{sheet}} = \text{round}\left(100 \times \frac{|O_{\text{ac}}|}{|O|}\right)$$
- **已验证算法模板加分 $B_{\text{snippet}}$**：工作区存在匹配该节点的已验证模板（`verified == true`）时固定 `+15`（否则 `0`）。
- **路径 A 最终熟练度**：$\text{sheet\_proficiency} = \min(100, P_{\text{sheet}} + B_{\text{snippet}})$。
- **路径 A 达标等级**：
  - `proficient`（熟练）：$\text{sheet\_proficiency} \ge 85$，且当存在必做/选做区分（$|R| > 0$ 且 $|O| > 0$）时要求必做题全部完成（$|R_{\text{ac}}| = |R|$）；
  - `familiar`（熟悉）：$\text{sheet\_proficiency} \ge 50$；
  - `novice`（入门）：$|R_{\text{ac}}| + |O_{\text{ac}}| \ge 1$ 或 $B_{\text{snippet}} > 0$；
  - 否则 `untouched`。

> 示例：某展开后的 SFOI 节点含 6 道题（全必做）：过 1 题 → 17 分（入门）；过 3 题 → 50 分（熟悉）；过 5 题 → 83 分，若再有 1 份已验证模板 → 98 分（熟练），或过满 6 题 → 100 分（熟练）。整个过程完全不依赖题目是否有 Rating。

#### 路径 B：标签通用路径（跨平台刷题补充 / 无绑定题单节点）

对于匹配该节点 `tags`（仍严格遵循 Codeforces 粗标签隔离原则）的去重 AC 题目集合，每道题贡献单题熟练度分 $w(p)$：

| 题目难度信息 | 单题基础分 $w(p)$ | 说明 |
| :--- | :---: | :--- |
| 无 Rating（洛谷/校赛/手工题等） | `15` | 公平对待无 Rating 题目，约 6 题满熟练 |
| Rating `< 1200` | `10` | 入门巩固题 |
| Rating `1200–1599` | `15` | 标准训练题 |
| Rating `1600–1999` | `20` | 中高难度题 |
| Rating `≥ 2000` | `28` | 高难突破题 |

- 叠加已验证算法模板加分 `+15`，封顶 `100`：$\text{tag\_proficiency} = \min(100, \sum w(p) + B_{\text{snippet}})$。
- **路径 B 达标等级**：`≥ 85` 为 `proficient`、`≥ 50` 为 `familiar`、`≥ 1` 题或有已验证模板为 `novice`（节点仍可选配置 `NodeMasteryThresholds` 覆写 `familiar_proficiency` / `proficient_proficiency` 阈值）。

#### 手工状态覆盖规则

- `manual = "learning"`：展示为 `learning`，保留真实 `proficiency`；
- `manual = "proficient"`：若实绩未达 `proficient`，展示为 `proficient` 且 `self_assessed = true`（UI 清晰区分自评与实绩）；实绩达标后自动转为 `self_assessed = false`；
- `manual = "auto"`：完全按实绩计算。

---

## 4. 内置 SFOI 题单与重构后的默认技能树

### 4.1 版权、致谢与许可合规

内置默认题单 `builtin:sfoi-luogu` 改编自 **StudyingFather** 整理与维护的洛谷综合题单：

- **致谢对象**：**StudyingFather**（[Studying Father's Blog](https://studyingfather.com/archives/841)）及 [SFOI-Team/luogu-problem-list](https://github.com/SFOI-Team/luogu-problem-list) 全体贡献者；
- **许可协议**：[知识共享署名-相同方式共享 4.0 国际许可协议（CC BY-SA 4.0）](https://creativecommons.org/licenses/by-sa/4.0/deed.zh) 及附加 [The Star And Thank Author License (SATA)](https://github.com/zTrix/sata-license)；
- **合规落地方式**：
  1. 衍生题单数据独立存放于 `crates/xcpc-domain/data/sfoi-luogu-sheet.toml`（通过 `include_str!` 编译期嵌入），文件头部显式标注 CC BY-SA 4.0 + SATA 许可声明、原作者 **StudyingFather** 与原仓库链接；
  2. 仓库根目录补充/更新第三方版权说明（`THIRD_PARTY_NOTICES.md`），明确说明该衍生数据文件遵循 CC BY-SA 4.0 + SATA 相同方式共享；
  3. 桌面端题单页面底部及 `xcpc` CLI 输出中均展示 `attribution` 信息（作者 StudyingFather、原仓库链接、博客链接与 CC BY-SA 4.0 + SATA 协议链接）。

### 4.2 新默认技能树（`builtin:xcpc-default`，10 大领域 × 110 节点）

直接基于 `SFOI-Team/luogu-problem-list` v2.0 目录结构重建 `builtin:xcpc-default`：
- 合并 `Part 0 试机题` 进入 `Part 1 入门阶段`（作为 `intro-warmup` 起始节点），共 **10 大领域**；
- 展开原题单中含 H4 子节的 **9 个大专题**（整除相关、同余方程、组合数学、线性代数、数值方法、树上问题、网络流、离线算法、非传统题均展开到叶子小节，总计 **110 个叶子节点**，每节点精确 1:1 绑定 `builtin:sfoi-luogu` 的对应章节，平均每节点约 6.6 题）；
- 为全部 110 个节点补充：
  - 中英文双语名称；
  - 合理的域内与跨领域 DAG 前置边（`prereqs`）（画布层次由前置关系自动分层，见 8D §3.1）；
  - 精确算法标签别名（维持 32 个 Codeforces 粗标签严格隔离，保证跨平台刷 CF/AT 题时也能通过路径 B 自然累积熟练度）。

| # | 领域 ID | 领域名称（中 / 英） | 节点数 | 来源对应（SFOI v2.0） | 节点与章节粒度说明 |
| :-: | :--- | :--- | :---: | :--- | :--- |
| 1 | `intro` | 入门阶段 / Fundamentals | 5 | Part 0 + Part 1 | 试机题 (3) · 从零开始 (8) · 数组基础 (5) · 字符串基础 (6) · 函数递归及递推 (7) |
| 2 | `basic` | 基础算法 / Basic Algorithms | 8 | Part 2 | 模拟 (10) · 排序算法 (6) · 二分答案 (7) · 分治 (4) · 贪心 (8) · 构造 (3) · 高精度 (5) · 前缀和与差分 (5) |
| 3 | `search` | 搜索 / Search | 8 | Part 3 | DFS (5) · BFS (5) · 记忆化搜索 (4) · 搜索剪枝 (3) · 双向搜索 (3) · A* (1) · IDA* (2) · DLX (2) |
| 4 | `dp` | 动态规划 / Dynamic Programming | 12 | Part 4 | 线性 DP (12) · 背包 DP (10) · 区间 DP (7) · 树形 DP (13) · 状压 DP (12) · 倍增优化 DP (3) · 数据结构优化 DP (4) · 单调队列优化 DP (9) · 斜率优化 DP (8) · 决策单调性 (6) · 数位 DP (9) · 轮廓线 DP (4) |
| 5 | `string` | 字符串 / Strings | 8 | Part 5 | 字符串哈希 (3) · KMP (7) · Manacher (3) · Trie 树 (9) · AC 自动机 (10) · 回文自动机 (4) · 后缀数组 (10) · 后缀自动机 (8) |
| 6 | `math` | 数学 / Mathematics | 22 | Part 6（展开 5 个 H4 专题） | 位运算 (5) · 素数 (4) · 最大公约数 (6) · 欧拉函数 (4) · 线性同余与逆元 (7) · 中国剩余定理 (5) · 高次同余方程 (4) · 博弈论 (5) · 概率与期望 (14) · 排列组合 (10) · 卡特兰数与斯特林数 (10) · 容斥原理 (9) · 矩阵 (11) · 高斯消元 (6) · 线性基 (6) · 多项式 (24) · 莫比乌斯反演 (8) · 筛法 (7) · 线性规划 (2) · 三分法 (2) · 自适应辛普森法 (3) · 置换群 (5) |
| 7 | `ds` | 数据结构 / Data Structures | 18 | Part 7 | 链表 (2) · 栈 (4) · 队列 (1) · 并查集 (8) · 二叉堆 (6) · ST 表 (8) · 树状数组 (10) · 线段树 (14) · 分块 (8) · 可并堆 (7) · 主席树 (7) · 平衡树 (13) · 树链剖分 (12) · 树套树 (9) · 动态树 LCT (10) · 可持久化数据结构 (6) · K-D Tree (9) · 珂朵莉树 (2) |
| 8 | `graph` | 图论 / Graph Theory | 18 | Part 8（展开树上问题与网络流 H4） | 图的存储与遍历 (2) · 最短路 (11) · 二叉树 (6) · 树的直径 (5) · 最近公共祖先 (3) · 生成树 (6) · 拓扑排序 (3) · 差分约束 (5) · 图的连通性 (10) · 二分图 (11) · 最大流 (10) · 最小割 (7) · 费用流 (14) · 上下界网络流 (4) · 2-SAT (4) · 点分治 (10) · 虚树 (4) · 矩阵树定理 (4) |
| 9 | `geo` | 计算几何 / Computational Geometry | 3 | Part 9 | 凸包 (6) · 旋转卡壳 (2) · 半平面交 (6) |
| 10 | `misc` | 杂项 / Miscellaneous | 8 | Part 10（展开离线算法与非传统题 H4） | 模拟退火 (3) · 0/1 分数规划 (5) · CDQ 分治 (5) · 整体二分 (4) · 莫队 (9) · 奇怪的题目 (4) · 提交答案题 (10) · 交互题 (6) |

*(总计 `5 + 8 + 8 + 12 + 8 + 22 + 18 + 18 + 3 + 8 = 110` 个节点，完整覆盖原题单全部 725 道题目，无遗漏、无空章节。)*

---

## 5. 题目级「下一步推荐」引擎

在 `TrainingProgression` 中新增 `recommended_problems: Vec<RecommendedProblem>`（与保留的 `recommended_next_ids` 协同工作）：

### 5.1 推荐优先级算法

1. **候选节点排序**：
   - 第一优先级：用户手动标记为 `learning` 或已入门/熟悉但未达熟练（`novice` / `familiar`）的「推进中节点」（按熟练度从高到低，鼓励先完成快达标的专题）；
   - 第二优先级：前置均已点亮、当前 `untouched` 的「推荐下一步节点」（`recommended_next == true`，按领域顺序与自动分层的层序、列内序排序；8D 起每领域至多 1 个）。
2. **候选题目抽取**：
   - 遍历上述候选节点所绑定的题单章节；
   - 跳过已 AC 题目，按 **必做优先（`required == true`）→ 章节内原始顺序** 选取每个节点最多 1–2 道题，去重后输出前 **6 道** `RecommendedProblem`；
   - 每条推荐携带：`sheet_id`、`sheet_name`、`section_id`、`section_name`、`node_id`、`node_name`、`platform`、`problem_key`、`problem_id`、`title`、`url`、`required`、`note`、`reason`（8D 起为结构化字段 `kind` + `proficiency`，展示文案由 UI 生成）。8D 起推荐按领域分组输出（每领域 ≤ 3 道），并给出全局 `next_problem`。
3. **优雅回退**：
   - 若用户禁用了内置题单且未安装/创建任何绑定到候选节点的题单（`recommended_problems` 为空），UI 自动回退展示 `recommended_next_ids` 知识点标签，并给出轻量引导「添加或安装题单以开启题目推荐」。

---

## 6. 成就系统联动与调整

### 6.1 指标枚举更新（`AchievementMetric`）

1. **术语同步更名**（对应「精通 → 熟练」）：
   - `skill_mastered_count` → `skill_proficient_count`
   - `domain_fully_mastered` → `domain_fully_proficient`
2. **新增 3 个声明式题单指标**（在 `AchievementRule` 新增可选过滤字段 `sheet_id: Option<String>` 与 `include_optional: bool`）：

| 新指标 (`metric`) | 语义 | 可选过滤参数 |
| :--- | :--- | :--- |
| `sheet_items_solved` | 跨题单（或指定题单内）去重已 AC 的题单条目总数 | `sheet_id` |
| `sheet_sections_completed` | 已完成的题单章节数（章节内全部必做题 AC；全选做章节需至少 1 题 AC；若 `include_optional = true` 则需全部题目 AC） | `sheet_id`, `include_optional` |
| `sheets_completed` | 已完成的整份题单数（题单内所有章节均完成） | `sheet_id`, `include_optional` |

- 所有 3 个新指标均接入既有**按时间戳升序回溯引擎**，可精确记录每一阶达成的 `unlocked_at`、`unlocked_date` 与 `trigger_label`（如 `P1020 导弹拦截` 或章节名）。

### 6.2 内置成就调整

- 现有 40 项内置成就中所有涉及「精通」的标题与描述统一更新为「熟练」，`skill-coverage` 与 `skill-proficient`（原 `skill-mastery`）的 4 阶阈值适配新 110 节点树（保持 `[15, 35, 65, 95]` 与 `[5, 15, 30, 55]`）；
- 现有领域全点亮/全熟练类成就适配新的 10 大领域 ID（如新增 `search`、`misc`，原 `tree` 并入 `graph`）；
- **新增 3 项通用题单里程碑成就**（内置成就总数增至 43 项）：
  1. `sheet-chapters`（阶梯勋章 · 循序渐进）：累计完成题单章节数 `1 / 5 / 20 / 50`；
  2. `sheet-items`（阶梯勋章 · 按图索骥）：累计完成题单题目数 `10 / 50 / 150 / 400`；
  3. `sheet-clear`（高光勋章 · 题单通关）：完整通关至少 `1` 份题单。

---

## 7. 桌面端 UI 交互规格

严格遵守 [design-system.md](../../design-system.md) 的文案克制、零闪白、同心圆角与流畅感约束：

### 7.1 导航与信息架构

- 「训练 → 成长（Progression）」顶部子切换由二联升级为 **三联切换**：
  **`技能树 | 题单 | 成就`**（支持键盘切页与 URL/状态记忆）。

### 7.2 技能树视图升级

> 8D 修订：删除顶部「下一步推荐」条，推荐只在右栏（领域推荐 ≤ 3 道）；节点卡只保留名字与熟练度细条；检查器重排、手动状态移入 `⋯` 菜单。详见 [8D](./phase-8d-progression-ui-polish.md) §2–§4。

- **顶部「下一步推荐」条**：
  - 有 `recommended_problems` 时，展示精炼的推荐题目卡片（题名、所属知识点胶囊、必做/选做标、一句话提示），支持一键「打开原题」「记为 AC」或「在题单中查看」；
  - 无推荐题目时优雅回退为推荐知识点胶囊。
- **DAG 节点与右侧 Inspector**：
  - 节点卡片展示熟练度等级刻度与简洁熟练度百分比（`tabular-nums`）；
  - Inspector 新增 **「关联题单题目」** 区块：展示绑定章节完成度进度条（如 `4 / 6`）与题目列表，每道题支持一键打开外链、一键标记/撤销 AC、一键收入本地题库，并带「前往题单章节 →」跳转按钮；
  - 原手工状态按钮文案同步为 `自动 / 学习中 / 熟练`。

### 7.3 新增「题单」视图（`ProblemSheetsPane`）

> 8D 修订：左栏改为与技能树同骨架（188px、题单切换下拉、章节按领域分组）；统一题目行组件、去掉行与章节分隔线、必做为默认不标。详见 [8D](./phase-8d-progression-ui-polish.md) §5。

- **左侧栏**：题单列表（显示来源徽标：内置 / 插件 / 工作区、整体完成进度条与已完成章节数）+ 底部「新建题单」按钮；选中题单后下方展开其章节目录（点击平滑定位）。
- **右侧主区**：
  - 题单头部：名称、简介、整体完成进度（必做/总计）、筛选器（`全部 / 未完成 / 仅必做`）与搜索框；工作区题单额外提供「添加章节」「添加题目」轻量操作；
  - 章节折叠/展开列表：章节标题、关联技能节点胶囊（点击直接跳转至技能树并高亮选中该节点）、章节熟练度与完成计数；
  - 题目行：复选框/状态图标（一键切换本地 AC 打卡，自动同步的 AC 显示只读已同步图标）、题号与标题（点击打开原题外链）、必做/选做轻量标识、一句话 `note`、右侧快捷动作（「收入题库」或「打开题库编辑」）；
  - 底部归属与许可栏：当题单声明了 `attribution` 时，克制展示原作者署名（如 `致谢：StudyingFather`）、原仓库/来源链接与许可协议（如 `CC BY-SA 4.0 + SATA`）。
- **轻量工作区题单创建/添加 GUI**：
  - 「新建题单」弹窗：填写 ID、名称、简介即可原子写入 `training/sheets/<id>.toml`；
  - 「添加章节 / 添加题目」表单：支持输入外部 OJ 平台 + 题号 + 链接，或直接从工作区本地题库选择 `problem_id`，并勾选关联的技能节点与必做/选做属性。

---

## 8. CLI、MCP、Plugin SDK 与文档同步面

| 层面 | 变更内容 |
| :--- | :--- |
| **`xcpc-domain`** | 新增 `ProblemSheetDef` / `ProblemSheetSectionDef` / `ProblemSheetItemDef` / `SheetAttribution`、`sfoi-luogu-sheet.toml` 嵌入与加载器；重构 `builtin_default_skill_tree()`（10 域 110 节点）与 `builtin_default_achievements()`（43 项）；全栈更名 `MasteryLevel` / `SkillManualStatus` / `AchievementMetric` |
| **`xcpc-plugin`** | `PluginManifest` 新增 `problem_sheets: Vec<ProblemSheetSpec>`（`training_pack` 能力下免信任加载）；`xcpc plugin check` 校验题单 TOML 合法性 |
| **`xcpc-sync`** | 加载三层题单、AC 匹配、双向绑定、0–100 熟练度计算、题目级下一步推荐、3 个新成就指标回溯、工作区题单原子读写与快速 AC 打卡 |
| **`xcpc-app`** | 暴露题单列表/详情读取、工作区题单创建/增删章节与条目、题单条目快速 AC 切换 |
| **`xcpc` CLI** | `xcpc training progression` 输出新增 `sheets`、`recommended_problems` 与 `proficiency`；新增 `xcpc training sheets [list|show|create|add-item]` 子命令 |
| **`xcpc-mcp`** | 新增 `list_problem_sheets`、`get_problem_sheet`、`upsert_problem_sheet`（写操作受 `--read-only` 保护），并同步更新 `get_training_progression` 返回结构 |
| **`packages/plugin-sdk`** | 升级类型定义（`ProblemSheetSpec`、`ProblemSheetDef`、更新 `MasteryLevel` 与 `AchievementMetric` 联合类型） |
| **文档与校验** | 同步更新 `docs/plugin-development.md`、`website/docs{,-en}/plugins/training-packs.md`、`website/docs{,-en}/training/dashboard.md`、`website/docs{,-en}/reference/workspace-files.md`、`THIRD_PARTY_NOTICES.md`，并通过 `python3 scripts/check-plugin-docs.py` |

---

## 9. 分阶段实施与验收清单

1. **Stage 1（数据与 Domain）**：编写脚本从 `SFOI-Team/luogu-problem-list` v2.0 生成 `crates/xcpc-domain/data/sfoi-luogu-sheet.toml`（带 CC BY-SA 4.0 + SATA 与 StudyingFather 署名头），重构 `progression.rs` 与 `progression_builtin.rs`，通过全量 `xcpc-domain` 与 `xcpc-plugin` 单测。
2. **Stage 2（核心引擎）**：实现 `xcpc-sync` 三层题单加载、0–100 熟练度引擎、题目级推荐与 3 个新成就指标回溯，覆盖单元测试（含无 rating 题熟练度、必做/选做权重、双路径取高值、题单成就时间线回溯）。
3. **Stage 3（App / CLI / MCP / SDK）**：补齐 `xcpc-app`、`xcpc-mcp`、`xcpc` CLI 与 `packages/plugin-sdk`，通过全部集成测试。
4. **Stage 4（桌面端 UI）**：落地 `ProblemSheetsPane`、升级 `SkillTreePane` 与 `AchievementsPane`、补齐 `progressionLogic` 与组件单测并通过 `nsh check && nsh test`。
5. **Stage 5（文档与全量 CI）**：同步更新中英双语文档站与插件开发文档，通过全部本地 CI 检查（`cargo fmt`、`cargo clippy`、`cargo test`、`nsh check && nsh test`、`check-plugin-docs.py`、Zensical 双语构建）。
