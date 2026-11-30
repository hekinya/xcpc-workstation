---
title: 数据视图与手动记录
---

# 数据视图与手动记录

在桌面端切换至「训练」空间后，顶部工具栏提供**总览**、**成长**、**比赛日历**、**提交**、**题解**五个子视图，以及「同步」与「记一题」快捷操作；所有核心指标与记录能力也均通过 `xcpc training` CLI 和 MCP 工具完整暴露。

![XCPC Workstation 训练看板总览界面](../assets/images/training.png)

---

## 五大子视图

### 1. 总览（Overview）

总览页顶部提供全局时间窗切换（**近 30 天 `30d`**、**近 90 天 `90d`**、**今年 `year`**、**全部 `all`**），下方由四组数据卡片构成：

- **统一指标带（KPI Band）**：
  - 各已配置 OJ 平台的当前 Rating（附带分段色点与历史最高 Rating，无 Rating 平台显示过题数与提交数）；
  - 当前时间窗内的**过题数（Solved）**与提交总数；
  - **连续活跃天数（Streak）**与历史最长连续天数；
  - **今日过题数（Today）**与今日提交数。
- **滚动 12 月双模式热力图**：
  - 固定展示截至今日的近 52–53 周活跃网格（自动跨年拼接）；
  - 支持在**「每日题数」**（每日去重 AC 题数）与**「每日最高难度」**（按三层 z-index `effective_priority` 选出当日胜出题，直接采用该题所属平台的原生难度配色着色，悬停提示显示平台、题号与原生难度标签）两种模式之间切换；悬停或点击任意日期可查看当日详情。
- **Rating 走势与按平台难度趋势**：
  - **Rating 走势图**：按平台绘制历次比赛后的 Rating 变化曲线（遵循插件声明的 `[rating]` 原生色阶），展示单场排名与增减幅度；
  - **按平台独立难度趋势 / 档位分布**：不再跨平台混算难度；连续评分制平台（`kind = "rating"`，如 Codeforces、AtCoder、牛客）展示原生分位趋势（`P75 / P90 / median`），离散分档平台（`kind = "tiers"`，如洛谷、QOJ）展示各原生档位的 AC 数量分布。
- **难度分桶与标签分布（支持下钻）**：
  - 左侧按统一 Rating 区间展示过题分桶柱状图；
  - 右侧按算法标签统计过题数与平均难度，支持设置最低难度阈值（全部 / `≥ 1600` / `≥ 1900` / `≥ 2200`）；
  - **点击任意难度柱或标签行**，都会直接携带对应筛选条件下钻跳转至「提交」视图。

### 2. 成长（Progression：算法技能树、题单与里程碑成就）

成长视图基于全量历史训练数据（不受总览页时间窗影响）派生，在顶部工具栏提供**技能树**、**题单**与**成就**三联分段视图：

- **算法技能树（统一 0–100 熟练度模型）**：内置基于 StudyingFather 洛谷综合题单目录重构的 `builtin:xcpc-default` **10 大领域 × 110 节点**横向 DAG 图谱。所有节点采用零 Rating 依赖的 **0–100 统一熟练度模型**：绑定题单章节时由必做/选做题完成度驱动（路径 A），跨平台刷题则按标签过题累积（路径 B），两者取较高值并叠加已验证**算法模板**（`snippets/`）的 `+15` 加分，派生 5 档熟练度（未接触 / 学习中 / 入门 / 掌握 / 熟练）。右侧检查器在未选中节点时列出当前领域最多 3 道具体推荐题目（`recommended_problems`，优先取推进中或前置已就绪的节点），画布上每个领域至多一个节点标为「下一步」；若某技能的后续技能已达到掌握，该技能会显示为「根据后续技能推断」的熟练，不再被推荐。支持在检查器的 `⋯` 菜单中手动覆盖节点状态（`auto` / `learning` / `proficient`，原子写入 `training/skill-states.toml`，绝不修改 `problem.toml`），也支持通过 `training/progression.toml` 与纯声明式 `training_pack` 插件切换预设图谱或叠加自定义节点。
- **题单（Problem Sheets）**：支持三层统一题单来源——内置题单 `builtin:sfoi-luogu`（改编自 **StudyingFather** 整理维护的 [SFOI-Team/luogu-problem-list](https://github.com/SFOI-Team/luogu-problem-list) v2.0，共 110 节 725 题，遵循 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/deed.zh) 与 [SATA](https://github.com/zTrix/sata-license) 协议共享，页面底部与 CLI 均清晰展示原作者署名、博客链接与许可信息）、`training_pack` 插件声明式题单与工作区可编辑题单（`training/sheets/*.toml`）。每道题目的 AC 状态自动与 `oj_sync.db`、工作区题库和 `training/logs.jsonl` 合并派生，支持在桌面端一键记为 AC / 撤销 AC、跳转原题链接、收入本地题库，以及在题单章节与技能树节点之间双向跳转。
- **里程碑成就**：内置 **43 项**声明式成就（20 项 4 阶实绩勋章、15 项显式高光与 8 项隐藏彩蛋，含 3 项题单进度成就，基于 27 种声明式指标原语），按全量提交、题单记录与工作区产物时间戳确定性回溯真实达成日期与触发题目；支持通过 `training/progression.toml` 或 `training_pack` 插件追加自定义声明式成就。

#### 自定义技能树、题单与成就（`training/progression.toml`）

无需编写插件，在工作区新建 `training/progression.toml` 即可切换至插件预设、禁用内置题单、补充个人常用标签别名，或在内置图谱上叠加自定义节点：

```toml
# 切换至已安装 training_pack 插件提供的预设（省略时默认 "builtin:xcpc-default"）
preset = "plugin:my-training-pack/icpc-sprint"

# 可选：禁用内置或插件题单（隐藏且不参与熟练度/推荐/成就计算）
disabled_sheets = ["builtin:sfoi-luogu"]

# 为已有节点追加自定义标签别名，匹配题库或外部 OJ 的细粒度标签
[tag_aliases]
segtree = ["segment-tree", "zkw-segtree"]

# 在基底图谱上叠加自定义节点
[[nodes]]
id = "slope-trick"
domain = "dp"
name = { zh = "斜率维护（Slope Trick）", en = "Slope Trick" }
prereqs = ["dp-cht"]
tags = ["slope-trick"]
```

完整配置字段与 27 种声明式成就指标说明，请参阅 [训练成长包插件](../plugins/training-packs.md) 与 [配置文件速查](../reference/workspace-files.md)。

### 3. 比赛日历（Contests）

聚合所有已启用 `oj_source` 插件同步到的赛程，按本地时间自动分组为**今天**、**本周**、**以后**（开启「显示已结束」开关后追加**已结束**分组）：

- 进行中的比赛实时显示剩余时间，未开始比赛显示倒计时与开赛时间；
- 存在多个平台时自动显示平台筛选条；
- 点击整行可直接在系统默认浏览器中打开对应比赛页面。

### 4. 提交检索与一键收入题库（Submissions）

集中检索 `oj_sync.db` 中的外部提交与本地记录，支持三种查看模式与多维组合筛选：

- **三种模式**：
  - **按提交（Raw）**：按提交时间倒序查看全部提交明细；
  - **按题目去重（By Problem）**：按 `(platform, problem_key)` 聚合，显示最新状态、总尝试次数与是否已通过；
  - **仅未过题（Unsolved Only）**：自动按题去重并筛选出尝试过但尚未 AC 的题目，便于集中补题。
- **筛选、排序与单题优先级覆写**：支持自由文本搜索（题号、标题、比赛 ID）、平台筛选、评测结果（`AC`、`WA`、`TLE` 及展开项 `MLE`、`RE`、`CE`）、平台感知的原生难度筛选（选中离散 `tiers` 平台时切换为原生档位选择，选中 `rating` 平台时显示原生数值区间）、从总览页下钻带入的标签筛选，以及按时间或跨平台 `effective_priority`（降序/升序）排序；支持对单题设置或重置自定义优先级覆写（存储于 `<dataDir>/oj_sync.db`，绝不写入 `problem.toml`）。
- **一键收入题库**：悬停任意未入库的外部题目即可点击收入当前工作区题库。Core 会按 `[[source]]` 自动去重，从 `oj_sync.db` 补全标题、原生难度值与标签（优先采用插件 `[oj].slug_prefix` 生成建议 ID），并调用对应插件的 `fetchProblem` 自动将题面正文（`statement.md`）与样例（`samples/01.in`、`01.ans` 等）原子落盘（离线或遇反爬时静默降级为仅写入元数据），同时在提示条中提供一键跳转到出版工作室「题解」标签页的入口；已在题库中的题目会直接显示「已在题库」与「打开」入口。

### 5. 题解聚合（Editorials）

左右分栏展示当前工作区所有包含非空 `editorial.md` 的题目，方便赛前复盘与专题复习：

- **左侧列表**：支持按关键词（题目 ID、标题、标签、题解摘要）、算法标签和难度区间筛选；
- **右侧预览**：选中条目后即时渲染该题目的 Typst 题解预览（`book = "editorial"`），点击编辑按钮可直接跳转至出版工作室修改 `editorial.md`。

---

## 手动记录与 `training/logs.jsonl`

对于非同步平台（如校内 OJ、洛谷、线下模拟赛、纸面推导）或需要手动标注补题状态（如将外部 AC 标记为 `upsolved`、将题库题目加入 `todo`）的场景，可以通过桌面端右上角**「记一题」**弹窗或 CLI 追加记录到工作区的 `training/logs.jsonl` 中。

在桌面端「记一题」弹窗中，支持三种录入方式：

1. **关联已有题库题目**：输入关键词实时检索当前工作区题目并标记状态；
2. **粘贴外部题目链接**：自动调用已启用插件离线解析平台与题号，并从 `oj_sync.db` 补全元信息；
3. **自由填写独立记录**：直接填写标题、可选难度 Rating、标签、日期与简短备注，无需先在题库建题；若选择**「保存并写题解」**，会自动在题库中创建或关联题目并打开题解编辑器。

---

## `xcpc training` 命令行用法

`xcpc training` 提供 10 个子命令，均支持全局 `--json` 参数输出结构化 JSON，便于脚本统计或外部集成。

### `xcpc training status` — 修改工作区题目的训练状态

为当前工作区已有题目追加一条状态变更记录到 `training/logs.jsonl`，并输出合并外部同步后的最新派生状态。

```bash
# 标记题库中的题目为已补题 / 待做 / 已尝试 / 通过
xcpc training status cf-1999a upsolved
xcpc training status tree-dp todo

# 清除该题目的手动状态覆盖（恢复为纯外部同步状态或 none）
xcpc training status cf-1999a clear
```

可选状态值：`todo`、`attempted`、`ac`、`upsolved`、`clear`。

### `xcpc training log` — 记录手动训练条目

支持为工作区题目标记状态，或记录一条独立的外站/线下训练条目；支持 `--create-in-library` 同步收入题库。

```bash
# 记录一条独立的外站/线下刷题条目
xcpc training log \
  --title "P3805 manacher" \
  --platform luogu \
  --rating 1800 \
  --tags string,manacher \
  --status ac \
  --note "注意边界哨兵字符"

# 通过外站链接记录并同步收入当前工作区题库
xcpc training log \
  --url "https://codeforces.com/problemset/problem/1999/A" \
  --status upsolved \
  --create-in-library

# 为工作区已有题目指定历史时间记录状态（RFC 3339）
xcpc training log --problem cf-1999a --status ac --at "2026-11-20T14:30:00Z"
```

常用选项：

| 选项 | 说明 |
| :--- | :--- |
| `--problem <ID>` | 关联工作区已有题目 ID（独立记录时省略） |
| `--title <TITLE>` | 题目标题（独立记录必填，除非可从 `--url` 或 `--problem` 解析） |
| `--status <STATUS>` | 训练状态：`ac`（默认）、`upsolved`、`attempted`、`todo`、`clear` |
| `--rating <INT>` | 统一难度 Rating |
| `--tags <T1,T2>` | 逗号分隔的标签列表 |
| `--platform <NAME>` | 平台标识（如 `codeforces`、`luogu`、`local`） |
| `--url <URL>` | 外部题目链接（已启用插件可识别时自动离线解析） |
| `--at <RFC3339>` | 记录时间戳（默认当前 UTC 时间） |
| `--note <TEXT>` | 简短备注 |
| `--create-in-library` | 同时在工作区题库中创建或关联对应题目 |

### `xcpc training dashboard` — 查看训练看板指标

输出各平台账号概况、KPI、连续活跃天数、热力图数据、Rating 曲线、难度突破趋势（P75/P90）、难度分桶与标签分布。

```bash
# 默认查看全量时间窗
xcpc training dashboard

# 查看近 90 天指标，并仅统计 Rating >= 1900 的标签分布（JSON 输出）
xcpc training dashboard --window 90d --min-rating 1900 --json

# 指定热力图统计年份
xcpc training dashboard --year 2026
```

- `--window <30d|90d|year|all>`：统计时间窗（默认 `all`）。
- `--year <YYYY>`：热力图自然年（默认当年）。
- `--min-rating <INT>`：标签分布的最低统一 Rating 过滤阈值。

### `xcpc training contests` — 查询比赛日历

```bash
# 查看近期与进行中的全部平台比赛
xcpc training contests

# 仅查看 AtCoder 比赛并包含已结束赛程
xcpc training contests --platform atcoder --all
```

### `xcpc training submissions` — 检索提交记录

```bash
# 按题去重，仅列出未通过的 Codeforces 1600–2100 分题目
xcpc training submissions \
  --by-problem \
  --unsolved \
  --platform codeforces \
  --min-rating 1600 \
  --max-rating 2100

# 按标签、结果与关键词检索，并按跨平台优先级降序排序
xcpc training submissions --tag dp --verdict AC --search "tree" --sort-by priority_desc --limit 50 --offset 0 --json
```

常用选项：`--by-problem`、`--unsolved`、`--platform <ID>`、`--verdict <V>`、`--min-rating <INT>`、`--max-rating <INT>`、`--tag <TAG>`、`--search <TEXT>`、`--sort-by <submitted_at|priority_desc|priority_asc>`、`--limit <N>`（默认 `100`）、`--offset <N>`（默认 `0`）。

### `xcpc training editorials` — 检索工作区题解

列出当前工作区中所有包含非空 `editorial.md` 的题目及其摘要：

```bash
# 检索带有 dp 标签且难度 >= 1800 的题解
xcpc training editorials --tag dp --min-rating 1800

# 按关键词检索（匹配题目 ID、标题、标签与题解摘要）
xcpc training editorials --search "斜率优化" --max-rating 2400 --json
```

### `xcpc training progression` — 查看技能树、题单与里程碑成就进度

计算并输出全量历史技能树 0–100 熟练度、具体推荐题目（`recommended_problems`）、激活题单进度、已关联算法模板与全部成就进度及回溯达成日期：

```bash
# 查看当前工作区激活预设的成长进度
xcpc training progression

# 临时指定预设图谱并输出 JSON
xcpc training progression --preset builtin:xcpc-default --json
```

### `xcpc training skill-set` — 设置或清除技能树节点手动状态

原子写入工作区 `training/skill-states.toml` 并输出更新后的节点派生状态（受 `--read-only` 拦截）：

```bash
# 将指定节点标记为学习中或熟练（自评）
xcpc training skill-set dsu proficient
xcpc training skill-set bbst learning

# 恢复为完全按实绩自动推导
xcpc training skill-set bbst auto
```

### `xcpc training sheets` — 浏览与管理训练题单

查看内置、插件与工作区题单的完成进度及归属许可信息，或在工作区 `training/sheets/` 下创建与追加自定义题单（写操作受 `--read-only` 拦截）：

```bash
# 列出全部激活题单（含来源、完成度与署名摘要）
xcpc training sheets list
xcpc training sheets list --json

# 查看指定题单的章节、题目 AC 状态与完整署名/许可信息
xcpc training sheets show builtin:sfoi-luogu

# 新建工作区题单并追加题目条目
xcpc training sheets create my-dp-sprint --name "动态规划专项" --name-en "DP Sprint"
xcpc training sheets add-item my-dp-sprint linear-dp \
  --platform luogu \
  --problem-key P1020 \
  --title "导弹拦截" \
  --url "https://www.luogu.com.cn/problem/P1020"
```

### `xcpc training priority` — 管理平台默认优先级与单题优先级覆写

查看各 `oj_source` 平台的原生 `[difficulty]` / `[rating]` / `[oj]` 声明，调整平台级默认优先级（写入 `<dataDir>/sync_config.json`）或设置单题 z-index 优先级覆写（写入 `<dataDir>/oj_sync.db`，绝不写入工作区内容文件；写操作受 `--read-only` 拦截）：

```bash
# 查看已发现 OJ 平台的原生难度声明与当前平台级覆写
xcpc training priority platforms
xcpc training priority platforms --json

# 调整离散分档平台的档位权重，或为连续评分平台设置整体偏移量
xcpc training priority set-platform luogu --tier 5=2100 --tier 6=2450
xcpc training priority set-platform atcoder --offset 200
xcpc training priority reset-platform atcoder

# 查看、设置与清除单题优先级覆写
xcpc training priority list --platform luogu
xcpc training priority set luogu P1001 900
xcpc training priority reset luogu P1001
```
