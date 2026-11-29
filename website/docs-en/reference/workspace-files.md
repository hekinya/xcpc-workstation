---
title: Configuration File Reference
---

# Configuration File Reference

XCPC Workstation uses an **open directory as the single source of truth**. All workspace settings, problem metadata, contest definitions, Algorithm Snippets, and Team Reference Document (TRD) handbooks are stored as standard TOML files suited for Git version control and manual review.

> **Preserving unknown fields and comments**: All Core writes to `workspace.toml`, `problem.toml`, `contest.toml`, `snippet.toml`, and `trd.toml` perform semantic in-place edits with `toml_edit` and atomic persistence (temporary file + rename). Hand-written comments and custom unknown fields are preserved when files are edited through the desktop app, CLI, or MCP.
>
> Exception: `[[source]]` entries in `problem.toml` enforce `deny_unknown_fields` and accept only `platform`, `id`, and `url`.

---

## 1. `workspace.toml` (Workspace Root Configuration)

Located at the workspace root. It marks the workspace boundary and stores workspace-wide shared settings (personal preferences and UI themes are stored separately in the user's global `<dataDir>/prefs.json` and `<dataDir>/theme.toml`).

### Fields

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `template` | `string` | No | — | Default statement template name for the workspace (e.g. `"olymp-classic"`, `"cnoi-classic"`, a custom `templates/<name>.typ`, or a plugin template `"plugin:<plugin-id>/<template-id>"`). |
| `editorial-template` | `string` | No | — | Default independent editorial template name (supports `templates/<name>.typ` or `"plugin:<plugin-id>/<template-id>"`); if omitted, editorials inherit the statement template. |
| `groups` | `string[]` | No | `[]` | Declared persistent problem groups (displayed in declared order). |
| `training` | `bool` | No | `true` | Whether to enable the **Training** space in the desktop app. |
| `snippets` | `bool` | No | `true` | Whether to enable the **Snippets** space (Algorithm Snippets and Team Reference Document (TRD)) in the desktop app. |
| `[template-options.<tpl>]` | `table` | No | `{}` | Workspace-level default template options, namespaced by template ID (overridden by matching contest or problem keys). |

### Minimal Example

```toml
template = "olymp-classic"
groups = ["Regional Selection", "Warmup"]
training = true
snippets = true

[template-options.olymp-classic]
body-size = "11pt"
```

---

## 2. `problem.toml` (Problem Metadata & Build Specification)

Located at `problems/<slug>/problem.toml`. The directory name `<slug>` is the permanent problem ID and is never renamed after creation. Training status is never written into this file; it is derived at runtime by merging `training/logs.jsonl` with the global `<dataDir>/oj_sync.db`.

### Core Fields

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `title` | `string` | Yes | Problem title. |
| `group` | `string` | No | Name of the persistent problem group. |
| `rating` | `integer` | No | Problem difficulty rating (non-negative integer). |
| `tags` | `string[]` | No | List of algorithm or topic tags. |
| `author` | `string` | No | Author attribution. |
| `[limits]` | `table` | No | Time, memory, and file I/O limits: `time` (e.g. `"1s"`), `memory` (e.g. `"256MB"`), `input`, `output` (omit or leave empty for standard I/O). |
| `[[source]]` | `table[]` | No | External OJ identifiers: `platform` (required), `id` (required), `url` (optional). Strictly validated to allow only these three fields. |
| `[template-options.<tpl>]` | `table` | No | Per-problem template option overrides, namespaced by template ID. |

### Problem Authoring & Export Fields (Optional)

| Field | Type | Description |
| :--- | :--- | :--- |
| `[package]` | `table` | `checker` (`wcmp`/`ncmp`/`fcmp`/`lcmp`/`rcmp4`/`rcmp6`/`rcmp9`/`yesno`/`nyesno`, or `"checker.cpp"`; if omitted, uses `checker.cpp` when present, otherwise `wcmp`); `runs` (multi-run communication pass count; enabled when `>= 2`). |
| `[[subtask]]` | `table[]` | OI subtasks: `id` (required), `score` (non-negative integer, required), `depends` (list of dependency subtask IDs), `scoring` (`"min"` for all-or-nothing or `"sum"` for proportional scoring; defaults to `"min"`). |
| `[[test]]` | `table[]` | Test declarations: hand-written `file` (e.g. `"tests/hand-01.in"`) or generator `gen` (mapping to `generators/<gen>.cpp`) + `args` (supports `{i}` expansion over `1..=repeat`), `repeat`, `tag`, `name`, `sample` (writes back to `samples/` when `true`), `subtask`. |
| `[solutions.<name>]` | `table` | Solution declaration (mapping to `solutions/<name>.cpp`): `main` (whether this is the main reference solution), `expect` (expected verdict, e.g. `"AC"` or `["WA", "TLE"]`), `tags` (run only on tests matching these tags), `score` (expected total score, integer or `[min, max]`), `subtasks` (map of subtask ID to expected verdict). |

> **Functional interactive `grader/` directory convention**: Placing `grader.cpp` (the judging grader linked against contestant solutions) and header files (`*.h` / `*.hpp`) under `problems/<slug>/grader/` automatically enables functional interactive judging (combinable with `interactor.cpp` for dual-process mode). You may optionally include `grader/sample_grader.cpp` as the local debugging grader distributed to contestants; builds and verification automatically check that it compiles and links cleanly with the main solution.

### Minimal Example

```toml
title = "Tree Beacons"
group = "Regional Selection"
rating = 1900
tags = ["tree", "dp"]
author = "Problem Committee"

[limits]
time = "1s"
memory = "256MB"

[[source]]
platform = "codeforces"
id = "1999A"
url = "https://codeforces.com/problemset/problem/1999/A"

[package]
checker = "wcmp"

[[test]]
gen = "gen_random"
args = "--n 100000 --seed {i}"
repeat = 5
tag = "max"

[solutions.std]
main = true
expect = "AC"

[solutions.brute]
expect = ["TLE", "WA"]
```

---

## 3. `contest.toml` (Contest Composition & Overrides)

Located at `contests/<id>/contest.toml`. Contests reference problems from the library via **live references**; `[[problem]]` overrides may only change metadata and per-problem template options, never statement prose, samples, or assets.

### Fields

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `name` | `string` | Yes | — | Contest name. |
| `location` | `string` | No | — | Contest venue or location. |
| `date` | `string` | No | — | Contest date text. |
| `author` | `string` | No | — | Author or organizing credits. |
| `language` | `string` | No | `"chinese"` | Publication language: `"chinese"` or `"english"`. |
| `show-metadata` | `bool` | No | `true` | Whether to display the problem limits header table (overridable per problem). |
| `cover` | `bool` | No | `true` when `>= 2` problems | Whether to generate a cover page with the problem list. |
| `blank-pages` | `bool` | No | `false` | Whether to force each problem to start on an odd page (inserting blank pages for duplex printing). |
| `template` | `string` | No | Inherits workspace default | Statement template name for this contest, supporting workspace `templates/<name>.typ` or plugin templates `"plugin:<plugin-id>/<template-id>"` (if `contests/<id>/template.typ` exists, the contest-specific template takes precedence). |
| `editorial-template` | `string` | No | Inherits workspace default or statement template | Independent editorial template name for this contest, also supporting `"plugin:<plugin-id>/<template-id>"`; when explicitly set, takes precedence over `contests/<id>/template.typ` and `template`. |
| `[template-options.<tpl>]` | `table` | No | `{}` | Contest-level template option overrides. |
| `frozen` | `bool` | No | `false` | Whether the contest is finalized; when `true`, it is read-only and rendered from `snapshot/`. |
| `archived` | `bool` | No | `false` | Whether the contest is archived (orthogonal to `frozen`; archived contests are read-only and folded under the sidebar's Archived section). |
| `[[problem]]` | `table[]` | No | `[]` | Ordered list of referenced problems: `id` (problem slug, required), `label` (problem letter such as `"A"`, required), plus optional overrides `title`, `limits`, `show-metadata`, and `options.<tpl>`. |

### Minimal Example

```toml
name = "2026 Autumn Selection Contest"
location = "Beijing"
date = "November 2026"
language = "english"
show-metadata = true
blank-pages = false
template = "olymp-classic"
frozen = false

[[problem]]
id = "tree-beacon"
label = "A"

[[problem]]
id = "crc-check"
label = "B"
title = "Cyclic Redundancy Check (Adapted)"
limits = { time = "2s", memory = "512MB" }
```

---

## 4. `snippet.toml` (Algorithm Snippet Metadata & Verification)

Located at `snippets/<slug>/snippet.toml`. The same directory holds `code.hpp` (omitted for formula-only reference cards), `notes.md`, and verification sources. Inter-snippet dependencies are not written into this file; Core automatically resolves the dependency graph from `#include "<slug>/code.hpp"` directives (with optional `./` or `../` prefixes) in `code.hpp`. Verification state (`passed` / `stale` / `failed` / `unverified`) is cached in `.xcpc/snippet-verify/<slug>.json` without modifying this file.

### Fields

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `title` | `string` | Yes | Algorithm Snippet title. |
| `tags` | `string[]` | No | List of category tags. |
| `time_complexity` | `string` | No | Time complexity note (also accepts alias `time-complexity`). |
| `space_complexity` | `string` | No | Space complexity note (also accepts alias `space-complexity`). |
| `description` | `string` | No | Short summary of purpose or usage. |
| `source_problem` | `string` | No | Workspace problem ID from which the snippet was extracted (also accepts alias `source-problem`). |
| `[[verify]]` | `table[]` | No | Verification sources, classified by `kind`:<br>- `kind = "self"`: `file` (path to self-test source inside the snippet directory; exit code 0 passes);<br>- `kind = "problem"`: `problem` (workspace problem ID) + `adapter` (adapter source path);<br>- `kind = "library_checker"`: `problem` (Library Checker problem ID) + `adapter` (adapter source path). |

### Minimal Example

```toml
title = "Number Theoretic Transform (NTT)"
tags = ["poly", "math"]
time_complexity = "O(n log n)"
space_complexity = "O(n)"
description = "Polynomial multiplication modulo 998244353"

[[verify]]
kind = "self"
file = "test.cpp"

[[verify]]
kind = "library_checker"
problem = "convolution_mod"
adapter = "verify_conv.cpp"
```

---

## 5. `trd.toml` (Team Reference Document Composition)

Located at `trds/<id>/trd.toml`. Organizes Algorithm Snippets into chapters via live references. When finalized, the source files, dependency closure, and exported PDF are frozen into `trds/<id>/snapshot/` under read-only protection.

### Fields

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `name` | `string` | Yes | — | Handbook title. |
| `author` | `string` | No | — | Team or author name. |
| `date` | `string` | No | — | Date text. |
| `template` | `string` | No | `"trd-compact"` | Typesetting template name (built-in preset `trd-compact` / `trd-book`, or a custom `templates/<name>.typ`). |
| `frozen` | `bool` | No | `false` | Whether the handbook is finalized; when `true`, it is read-only and rendered from `snapshot/`. |
| `archived` | `bool` | No | `false` | Whether the handbook is archived (orthogonal to `frozen`). |
| `[template-options.<tpl>]` | `table` | No | `{}` | Handbook-level template option overrides (such as `columns`, `hash-interval`, `strip-comments`). |
| `[[chapter]]` | `table[]` | No | `[]` | Ordered list of chapters: `title` (chapter title, required) and `items` (list of Algorithm Snippet slugs). |

### Minimal Example

```toml
name = "2026 ICPC Regional Team Reference Document"
author = "Team Name"
date = "November 2026"
template = "trd-compact"
frozen = false
archived = false

[template-options.trd-compact]
columns = 3
hash-interval = 10
strip-comments = false

[[chapter]]
title = "Math & Polynomials"
items = ["modint", "ntt"]

[[chapter]]
title = "Data Structures"
items = ["dsu", "segtree"]
```

---

## 6. `training/progression.toml` (Skill Tree & Achievement Customization)

Located at `training/progression.toml` (optional). Selects the active algorithm skill tree preset (built-in or supplied by a `training_pack` plugin) and overlays custom tag aliases, domains, skill nodes, or declarative achievements. For the full schema and all 24 declarative achievement metrics, see [Training Pack Plugins](../plugins/training-packs.md).

### Fields

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `preset` | `string` | No | `"builtin:xcpc-default"` | Base skill tree preset ID (e.g. `"builtin:xcpc-default"` or a plugin preset `"plugin:<plugin-id>/<tree-id>"`). |
| `[tag_aliases]` | `table` | No | `{}` | Additive tag aliases keyed by node ID (`<node_id> = ["tag1", "tag2"]`), merged with the preset's existing tags. |
| `[[domains]]` | `table[]` | No | `[]` | Additional or overridden algorithm domains: `id` (required), `name` (plain string or `{ zh, en }`, required), and `order` (optional sort order). |
| `[[nodes]]` | `table[]` | No | `[]` | Additional or overridden skill nodes: `id`, `domain`, and `name` (all required), `col` (horizontal depth column `0..=3`, default `0`), `prereqs` (prerequisite node IDs), `tags` (matching tag list), and optional `thresholds` (per-node mastery threshold overrides). |
| `[[achievements]]` | `table[]` | No | `[]` | Additional or overridden declarative achievements: `id`, `title`, `icon` (host whitelist icon name), and `rule` (`metric` plus optional filters) are required; optional `description`, `kind` (`"tiered"` / `"highlight"` / `"hidden"`), `tiers`, `display_tier`, `unit`, and `hidden_hint`. |

### Minimal Example

```toml
preset = "builtin:xcpc-default"

[tag_aliases]
segtree = ["segment-tree", "zkw-segtree"]
dsu = ["union-find"]

[[domains]]
id = "icpc-special"
name = { zh = "校队专题", en = "Team Topics" }
order = 10

[[nodes]]
id = "slope-trick"
domain = "icpc-special"
name = { zh = "斜率维护（Slope Trick）", en = "Slope Trick" }
col = 2
prereqs = ["dp-opt"]
tags = ["slope-trick"]

[[achievements]]
id = "team-dp-sprint"
title = { zh = "动态规划专项突破", en = "DP Specialist" }
description = { zh = "通过指定数量的 1900+ 难度 DP 题目", en = "Solve 1900+ rated DP problems" }
icon = "flame"
kind = "tiered"
tiers = [5, 15, 30, 50]
unit = { zh = "题", en = "problems" }

[achievements.rule]
metric = "ac_count"
min_rating = 1900
tags = ["dp"]
```

---

## 7. `training/skill-states.toml` (Manual Skill Node Overrides)

Located at `training/skill-states.toml` (optional). Stores manual status overrides set in the desktop skill tree inspector or via `xcpc training skill-set`, written atomically without modifying `problem.toml`. Only non-`auto` entries are persisted; setting a node back to `auto` removes its key.

### Fields

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `[states]` | `table` | No | Map of `<node_id> = "learning" \| "mastered"`. `"learning"` marks an untouched node as actively in progress; `"mastered"` marks a self-assessed mastered node. `auto` entries are omitted. |

### Minimal Example

```toml
# Manual skill node overrides (learning | mastered). Auto nodes are omitted.
[states]
bbst = "learning"
dsu-rb = "mastered"
```

---

## 8. `training/logs.jsonl` (Manual Training Log)

Located at `training/logs.jsonl` (optional). An append-only JSON Lines file where each line is a standalone JSON object recording a workspace problem status change or an independent external/offline practice entry. At runtime, it is merged with `<dataDir>/oj_sync.db` to derive each problem's effective training status.

### Fields

Each line must specify at least one of `problem_id`, a valid `source` (non-empty `platform` and `id`), or `title`.

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `at` | `string` | Yes | RFC 3339 UTC timestamp (e.g. `"2026-11-20T14:30:00Z"`). |
| `status` | `string` | Yes | Training status: `"todo"`, `"attempted"`, `"ac"`, `"upsolved"`, or `"clear"` (removes manual override). |
| `problem_id` | `string` | No | Associated workspace problem slug ID. |
| `source` | `object` | No | External OJ identifier object: `{ "platform": "...", "id": "...", "url": "..." }` (`url` optional). |
| `title` | `string` | No | Problem title (for standalone external or offline entries). |
| `platform` | `string` | No | Platform identifier (e.g. `"codeforces"`, `"luogu"`, `"local"`). |
| `url` | `string` | No | External problem URL. |
| `rating` | `integer` | No | Unified difficulty rating. |
| `tags` | `string[]` | No | List of algorithm tags (defaults to empty array when omitted). |
| `note` | `string` | No | Short note or review takeaway. |

### Example

```json
{"at":"2026-11-20T14:30:00Z","problem_id":"cf-1999a","status":"upsolved","note":"Upsolved after contest"}
{"at":"2026-11-21T09:15:00Z","status":"ac","title":"P3805 manacher","platform":"luogu","rating":1800,"tags":["string","manacher"],"url":"https://www.luogu.com.cn/problem/P3805","note":"Watch sentinel boundary characters"}
```
