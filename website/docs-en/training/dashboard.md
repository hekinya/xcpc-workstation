---
title: Dashboard Views & Manual Logging
---

# Dashboard Views & Manual Logging

Switching to the **Training** space in the desktop app presents five sub-views in the top toolbar — **Overview**, **Progression**, **Contests**, **Submissions**, and **Editorials** — alongside quick **Sync** and **Log Problem** actions. All core metrics and logging workflows are also exposed via the `xcpc training` CLI and MCP tools.

![XCPC Workstation Training Dashboard Overview](../assets/images/training.png)

---

## Five Sub-Views

### 1. Overview

The top of the Overview page provides a global time-window selector (**30 Days `30d`**, **90 Days `90d`**, **This Year `year`**, **All Time `all`**), followed by four data sections:

- **KPI Band**:
  - Current rating for each configured OJ platform (with tier color indicator and max rating; unrated platforms display solved and submission counts);
  - **Total Solved** and total submissions within the selected window;
  - **Streak** (consecutive active days) and longest historical streak;
  - **Today** solved count and submission count.
- **Rolling 12-Month Dual-Mode Activity Heatmap**:
  - Displays a rolling 52–53 week activity grid ending today (spanning across calendar years automatically);
  - Switches between **Daily Count** (unique AC problems per day) and **Max Difficulty** (selects the daily winning AC by maximum three-tier z-index `effective_priority` and colors the cell using that problem's native platform difficulty color, with tooltip details for platform, problem key, and native difficulty label); hover or click any cell to inspect daily details.
- **Rating History & Per-Platform Difficulty Trends**:
  - **Rating History**: Plots per-platform contest rating trajectories (using each plugin's native `[rating]` color scale) with rank and rating delta per contest;
  - **Per-Platform Difficulty Trends / Tier Distribution**: Computed independently per platform instead of mixing scales — continuous `rating` platforms (such as Codeforces and AtCoder) display native `P75 / P90 / median` percentile trends, while discrete `tiers` platforms display per-tier AC count distributions.
- **Difficulty Distribution & Tag Distribution (Click to Drill Down)**:
  - Left: bar chart of solved problems bucketed by unified rating range;
  - Right: solved count and average rating by algorithm tag, with a minimum rating threshold filter (**All** / `≥ 1600` / `≥ 1900` / `≥ 2200`);
  - **Clicking any difficulty bar or tag row** navigates directly to the **Submissions** view with the corresponding filters pre-applied.

### 2. Progression (Algorithm Skill Tree, Problem Sheets & Milestone Achievements)

Derived from full-history training data (independent of the Overview time-window filter), the Progression view provides a three-way **Skill Tree | Problem Sheets | Achievements** switcher in the top toolbar:

- **Algorithm Skill Tree (Unified 0–100 Proficiency Model)**: Ships with the built-in `builtin:xcpc-default` **10-domain, 110-node** horizontal DAG reconstructed from StudyingFather's Luogu Problem List taxonomy. Every node uses a rating-independent **0–100 proficiency score**: when bound to problem sheet sections, required/optional completion drives proficiency (Path A); cross-platform tag solves accumulate via Path B; the higher value wins and receives a `+15` bonus from verified workspace **Algorithm Snippets** (`snippets/`), mapping to 5 levels (`untouched` / `learning` / `novice` / `familiar` / `proficient`). With no node selected, the right-hand inspector lists up to 3 concrete recommended problems (`recommended_problems`) for the current domain, drawn from in-progress or prerequisite-ready nodes, and at most one node per domain is marked as the next step on the canvas. A node whose downstream skills already reach `familiar` is shown as inferred proficient and is no longer recommended. Manual status overrides from the inspector's `⋯` menu (`auto` / `learning` / `proficient`) are written atomically to `training/skill-states.toml` without touching `problem.toml`. Workspaces can also switch presets or overlay custom nodes via `training/progression.toml` and declarative `training_pack` plugins.
- **Problem Sheets**: Unifies three sheet sources — the built-in `builtin:sfoi-luogu` sheet (adapted from **StudyingFather**'s [SFOI-Team/luogu-problem-list](https://github.com/SFOI-Team/luogu-problem-list) v2.0, 110 sections and 725 problems, shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) and [SATA](https://github.com/zTrix/sata-license) with author attribution, source links, and license notice displayed in both the desktop UI and CLI), declarative `training_pack` plugin sheets, and editable workspace sheets (`training/sheets/*.toml`). Item AC states are derived at runtime from `oj_sync.db`, the workspace library, and `training/logs.jsonl`, supporting one-click local AC toggling, external problem links, library ingestion, and bidirectional navigation between sheet sections and skill tree nodes.
- **Milestone Achievements**: Ships with **43** built-in declarative achievements (20 four-tier badges, 15 highlight milestones, and 8 hidden achievements — including 3 problem-sheet milestones — powered by 27 declarative metric primitives) with deterministic ascending-timestamp backtracking for exact unlock dates and trigger problems. Custom declarative achievements can be added via `training/progression.toml` or `training_pack` plugins.

#### Customizing the Skill Tree, Sheets & Achievements (`training/progression.toml`)

Without writing a plugin, you can create `training/progression.toml` in your workspace to switch to a plugin-provided preset, disable built-in or plugin sheets, add custom tag aliases, or overlay custom nodes onto the base graph:

```toml
# Switch to a preset provided by an installed training_pack plugin (defaults to "builtin:xcpc-default")
preset = "plugin:my-training-pack/icpc-sprint"

# Optional: hide built-in or plugin sheets and exclude them from proficiency/recommendations/achievements
disabled_sheets = ["builtin:sfoi-luogu"]

# Add custom tag aliases to existing nodes to match fine-grained library or OJ tags
[tag_aliases]
segtree = ["segment-tree", "zkw-segtree"]

# Overlay a custom node onto the base skill tree
[[nodes]]
id = "slope-trick"
domain = "dp"
name = { zh = "斜率维护（Slope Trick）", en = "Slope Trick" }
prereqs = ["dp-cht"]
tags = ["slope-trick"]
```

For the complete configuration schema and all 27 declarative achievement metrics, see [Training Pack Plugins](../plugins/training-packs.md) and [Configuration File Reference](../reference/workspace-files.md).

### 3. Contests

Aggregates schedules synced from all enabled `oj_source` plugins and groups them by local time into **Today**, **This Week**, and **Later** (enabling the **Show finished** toggle appends a **Finished** group):

- Running contests show live remaining time; upcoming contests display a countdown and start time;
- A platform filter bar appears automatically when multiple platforms have contests;
- Clicking any row opens the contest page in your default browser.

### 4. Submissions & One-Click Library Ingestion

Searches external submissions from `oj_sync.db` together with local records across three display modes and multi-dimensional filters:

- **Three modes**:
  - **Submissions (Raw)**: Lists all individual submissions in reverse chronological order;
  - **By Problem**: Aggregates by `(platform, problem_key)`, showing the latest verdict, total attempt count, and solve status;
  - **Unsolved only**: Automatically deduplicates by problem and filters to attempted problems without an AC, ideal for targeted upsolving.
- **Filtering, Sorting & Per-Problem Priority Overrides**: Free-text search (problem key, title, or contest ID), platform filter, verdict (`AC`, `WA`, `TLE`, plus expandable `MLE`, `RE`, `CE`), platform-aware native difficulty filters (native tier picker for `tiers` platforms, native numeric range for `rating` platforms), tag filters carried over from Overview drill-downs, and sorting by submission time or cross-platform `effective_priority` (descending/ascending). You can also set or reset per-problem priority overrides (stored in `<dataDir>/oj_sync.db`, never in `problem.toml`).
- **One-click Add to Library**: Hover any external problem not yet in your workspace and click **Add to Library**. Core deduplicates by `[[source]]`, populates the title, native difficulty value, and tags from `oj_sync.db` (using `[oj].slug_prefix` when declared), and calls the plugin's `fetchProblem` hook to atomically persist `statement.md` and `samples/01.{in,ans}` into the workspace (gracefully degrading to metadata-only if offline or challenged), with a direct link in the confirmation toast to jump to the **Editorial** tab in Studio. Problems already in the workspace display an **Open** action directly.

### 5. Editorials

Displays a split-pane browser of every problem in the current workspace that has a non-empty `editorial.md`, designed for pre-contest review and topic revision:

- **Left list**: Filter by keyword (problem ID, title, tags, or editorial excerpt), algorithm tag, and difficulty range;
- **Right preview**: Renders a live Typst preview of the selected editorial (`book = "editorial"`), with an edit button to open `editorial.md` directly in Studio.

---

## Manual Logging & `training/logs.jsonl`

For platforms without automated sync (such as campus OJs, Luogu, offline mock contests, or paper derivations), or when manually annotating upsolve status (such as marking an external AC as `upsolved` or adding a library problem to `todo`), use the **Log Problem** dialog in the top-right corner or the CLI to append records to `<workspace>/training/logs.jsonl`.

The desktop **Log Problem** dialog supports three input workflows:

1. **Link an existing library problem**: Search workspace problems by keyword and record a status update;
2. **Paste an external problem URL**: Enabled plugins parse the platform and problem key offline and enrich metadata from `oj_sync.db`;
3. **Create a standalone entry**: Enter a title, optional difficulty rating, tags, date, and note without creating a problem directory first. Choosing **Save & Write Editorial** automatically creates or links the problem in the library and opens the editorial editor.

---

## `xcpc training` CLI Reference

`xcpc training` provides 10 subcommands. All subcommands support the global `--json` flag for structured machine-readable output.

### `xcpc training status` — Update a Workspace Problem's Training Status

Appends a status change record for an existing workspace problem to `training/logs.jsonl` and prints the resulting derived status after merging with external sync data.

```bash
# Mark library problems as upsolved / todo / attempted / ac
xcpc training status cf-1999a upsolved
xcpc training status tree-dp todo

# Clear the manual override (revert to external sync status or none)
xcpc training status cf-1999a clear
```

Valid status values: `todo`, `attempted`, `ac`, `upsolved`, `clear`.

### `xcpc training log` — Record a Manual Training Entry

Logs a status update for a workspace problem or a standalone external/offline practice entry. Pass `--create-in-library` to simultaneously create or link the problem in the workspace library.

```bash
# Log a standalone external or offline practice entry
xcpc training log \
  --title "P3805 manacher" \
  --platform luogu \
  --rating 1800 \
  --tags string,manacher \
  --status ac \
  --note "Watch sentinel boundary characters"

# Log via external URL and add to the workspace library
xcpc training log \
  --url "https://codeforces.com/problemset/problem/1999/A" \
  --status upsolved \
  --create-in-library

# Log an existing workspace problem with a backdated RFC 3339 timestamp
xcpc training log --problem cf-1999a --status ac --at "2026-11-20T14:30:00Z"
```

Common options:

| Option | Description |
| :--- | :--- |
| `--problem <ID>` | Associate with an existing workspace problem ID (omit for standalone entries) |
| `--title <TITLE>` | Problem title (required for standalone entries unless resolvable from `--url` or `--problem`) |
| `--status <STATUS>` | Training status: `ac` (default), `upsolved`, `attempted`, `todo`, `clear` |
| `--rating <INT>` | Unified difficulty rating |
| `--tags <T1,T2>` | Comma-separated list of tags |
| `--platform <NAME>` | Platform identifier (e.g., `codeforces`, `luogu`, `local`) |
| `--url <URL>` | External problem URL (parsed offline when recognized by an enabled plugin) |
| `--at <RFC3339>` | Record timestamp (defaults to current UTC time) |
| `--note <TEXT>` | Short note or takeaway |
| `--create-in-library` | Also create or link the problem in the workspace library |

### `xcpc training dashboard` — Query Dashboard Metrics

Outputs per-platform account summaries, KPIs, streak stats, heatmap data, rating curves, difficulty trend (P75/P90), difficulty buckets, and tag distribution.

```bash
# Default all-time window
xcpc training dashboard

# Inspect the last 90 days with tag stats filtered to rating >= 1900 (JSON output)
xcpc training dashboard --window 90d --min-rating 1900 --json

# Specify the calendar year for heatmap aggregation
xcpc training dashboard --year 2026
```

- `--window <30d|90d|year|all>`: Aggregation window (default `all`).
- `--year <YYYY>`: Calendar year for the heatmap (defaults to the current year).
- `--min-rating <INT>`: Minimum unified rating threshold for tag distribution.

### `xcpc training contests` — Query Contest Schedule

```bash
# View upcoming and running contests across all enabled platforms
xcpc training contests

# View AtCoder contests only, including finished ones
xcpc training contests --platform atcoder --all
```

### `xcpc training submissions` — Search Submissions

```bash
# Deduplicate by problem and list unsolved Codeforces problems rated 1600–2100
xcpc training submissions \
  --by-problem \
  --unsolved \
  --platform codeforces \
  --min-rating 1600 \
  --max-rating 2100

# Filter by tag, verdict, and keyword, sorted by cross-platform priority descending
xcpc training submissions --tag dp --verdict AC --search "tree" --sort-by priority_desc --limit 50 --offset 0 --json
```

Common options: `--by-problem`, `--unsolved`, `--platform <ID>`, `--verdict <V>`, `--min-rating <INT>`, `--max-rating <INT>`, `--tag <TAG>`, `--search <TEXT>`, `--sort-by <submitted_at|priority_desc|priority_asc>`, `--limit <N>` (default `100`), `--offset <N>` (default `0`).

### `xcpc training editorials` — Search Workspace Editorials

Lists all problems in the current workspace that contain a non-empty `editorial.md` along with excerpts:

```bash
# Search editorials tagged dp with rating >= 1800
xcpc training editorials --tag dp --min-rating 1800

# Search by keyword (matches problem ID, title, tags, and editorial excerpt)
xcpc training editorials --search "convex hull trick" --max-rating 2400 --json
```

### `xcpc training progression` — Inspect Skill Tree, Sheets & Milestone Achievements

Computes and outputs full-history skill tree 0–100 proficiency, concrete recommended problems (`recommended_problems`), active problem sheets, linked verified Algorithm Snippets, and achievement progress with backtracked unlock dates:

```bash
# Inspect progression using the workspace's active preset
xcpc training progression

# Temporarily evaluate against a specific preset in JSON format
xcpc training progression --preset builtin:xcpc-default --json
```

### `xcpc training skill-set` — Set or Clear a Skill Node's Manual Status

Atomically updates `<workspace>/training/skill-states.toml` and prints the updated derived node state (blocked under `--read-only`):

```bash
# Mark nodes as learning or self-assessed proficient
xcpc training skill-set dsu proficient
xcpc training skill-set bbst learning

# Revert to automatic derivation from solves, sheets, and verified snippets
xcpc training skill-set bbst auto
```

### `xcpc training sheets` — Inspect & Manage Problem Sheets

List active built-in, plugin, and workspace problem sheets with completion progress and attribution metadata, or create and extend workspace sheets under `training/sheets/` (write operations are blocked under `--read-only`):

```bash
# List all active problem sheets (with source, progress, and attribution summary)
xcpc training sheets list
xcpc training sheets list --json

# Show sections, per-problem AC status, and full attribution/license details
xcpc training sheets show builtin:sfoi-luogu

# Create a workspace sheet and append an item
xcpc training sheets create my-dp-sprint --name "动态规划专项" --name-en "DP Sprint"
xcpc training sheets add-item my-dp-sprint linear-dp \
  --platform luogu \
  --problem-key P1020 \
  --title "导弹拦截" \
  --url "https://www.luogu.com.cn/problem/P1020"
```

### `xcpc training priority` — Manage Platform & Per-Problem Difficulty Priorities

Inspect declared `[difficulty]` / `[rating]` / `[oj]` metadata across discovered `oj_source` plugins, customize platform-level default priorities (stored in `<dataDir>/sync_config.json`), or set per-problem z-index priority overrides (stored in `<dataDir>/oj_sync.db`, never mutating workspace content files; write subcommands are blocked under `--read-only`):

```bash
# List OJ platforms' native difficulty scales and active platform-level overrides
xcpc training priority platforms
xcpc training priority platforms --json

# Customize discrete tier weights or apply a constant offset for rating platforms
xcpc training priority set-platform luogu --tier 5=2100 --tier 6=2450
xcpc training priority set-platform atcoder --offset 200
xcpc training priority reset-platform atcoder

# List, set, and reset per-problem priority overrides
xcpc training priority list --platform luogu
xcpc training priority set luogu P1001 900
xcpc training priority reset luogu P1001
```
