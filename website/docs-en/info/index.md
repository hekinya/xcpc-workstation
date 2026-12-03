---
title: Info Hub (Directory, Feed, Standings & Wiki)
---

# Info Hub (Directory, Feed, Standings & Wiki)

The **Info** space (`Ctrl+5`, or `⌘+5` on macOS) provides a unified information, contest-simulation, and offline reference workspace with four views in the top segmented bar — **Directory | Feed | Standings | Wiki** (defaulting to **Directory**):

- **Directory**: Aggregates curated online judges, standings boards, official schedules, algorithm references, community groups, and personal entries.
- **Feed**: An opt-in local reader for competitor blogs, technical columns, and community subscriptions.
- **Standings**: Offline-first historical contest scoreboards and an anti-spoiler 5-hour local Virtual Participation (VP) workbench.
- **Wiki**: An offline algorithm reference engine for locally mounted Git repositories (such as OI-wiki, CP-Algorithms, or personal Markdown notes) and `.kpack.tar.zst` knowledge packs, featuring three-layer CJK/ASCII FTS5 search, personal notes, and bidirectional linkages with the Skill Tree, Algorithm Snippets, and read-only MCP tools.

Metadata and personal records live in the user-global database `<dataDir>/info.db` (shared across workspaces and isolated from problem repositories), full contest team/run payloads are cached as compressed files in `<dataDir>/board_cache/`, and rebuildable offline wiki full-text indices are stored separately in `<dataDir>/wiki_index.db`. The desktop app, the `xcpc info` CLI, and read-only MCP tools all share the same Rust Core. The left navigation rail never displays unread red dots or numeric badges.

---

## Directory View (Default)

The **Directory** view aggregates remote or local navigation manifests, directories provided by info source plugins (such as `xcpc-link` and `acmer-info`), and personal entries:

- **Category Sidebar**: The left sidebar lists **Pinned** and each source's categories, grouped and collapsible by source when there are several. The right pane shows one category at a time.
- **Search**: The search field at the top of the sidebar filters all entries instantly (title, description, URL, copyable values, metadata, notes, details, and tags), with results grouped by category.
- **Pinning**: Hover any entry to pin it. When pinned entries exist, the Directory opens on **Pinned**.
- **Grid & Table Layouts**:
  - **Grid layout (`layout = "grid"`, default)**: Equal-width, equal-height tiles that adapt to the window, each showing the site icon, name, and a one-line description. Clicking opens the URL in your system browser; entries with `copy_value` also expose a one-click copy pill.
  - **Table layout (`layout = "table"`)**: Designed for structured reference lists such as contest or community groups. Empty optional columns (`copy_value`, `meta`, `note`) hide automatically, and in a narrow window the note and description columns move into the row's expandable detail; rows offer a one-click copy pill (with inline transient confirmation), optional external links, and inline detail expansion for entries with `detail`.
- **Personal Entries**: In the Directory view, use **Add** in the toolbar to save custom URLs or copy-only entries (at least one of `url` or `copy_value` is required), with full editing, deletion, and pinning.

---

## Feed View (Opt-In)

The **Feed** view is an opt-in reader for competitor blogs, technical columns, and community RSS / Atom / JSON Feed subscriptions, built with a list-detail split layout:

- **Opt-In & Distraction-Free**: No feeds are pre-installed. When no feed sources are enabled, the view offers **Add Subscription** and **Get Feed Sources**; OPML import and export live in the **More** menu at the bottom of the **Manage Sources** dialog. The list shows a time only for items with a publish date, each row carries its feed source's own icon, and unread items are marked with a small dot beside the title.
- **Filtering & Full-Text Search**: Filter by keyword (FTS5 full-text search), source, or status (`All` / `Unread` / `Starred`), and mark all matching items as read in one action.
- **Non-Blocking Refresh**: Opening the view silently refreshes enabled sources whose TTL has elapsed (concurrently) while rendering local cache immediately. Native HTTP sources send `If-None-Match` / `If-Modified-Since` conditional requests without a `Referer` header, skip reparsing when the SHA-256 response hash is unchanged, and apply exponential backoff per failing source.
- **Retention**: Items are merged by a stable deduplication key without overwriting existing read or starred flags. Each source keeps up to 200 unstarred items by default; **starred items are never automatically pruned**.
- **Sanitization & Privacy**: HTML and Markdown bodies are sanitized in the Rust Core into clean Markdown (preserving headings, tables, fenced code blocks, and math delimiters while stripping scripts and forms). The reader typesets formulas (including those from MathJax, KaTeX, and Zhihu articles), nested lists, and highlighted code natively. **Remote images are never fetched automatically** — they show an **External image not loaded** card that can open them in the browser. Outbound links allow only `http://` and `https://` schemes.

### Feed Keyboard Shortcuts

When no text input is focused, you can navigate the feed entirely from the keyboard:

| Key | Action |
| :--- | :--- |
| `j` / `↓` | Next item |
| `k` / `↑` | Previous item |
| `m` | Toggle read / unread |
| `s` | Toggle star |
| `o` | Open original link in system browser |
| `r` | Refresh feed sources |

---

## Standings & Local VP

The **Standings** view has three levels: browse → contest page → final standings or a VP. The contest page shows nothing that gives results away, and final standings load only when you ask for them. Every standings source is normalized into a unified model before caching, and rankings are recomputed in memory by the Rust engine for any cutoff time, freeze window, or scoring ruleset.

### Browsing contests

- **By type and season**: A row of types (ICPC, CCPC, Provincial, Campus, and any other types your sources provide) sits at the top; below, contests are grouped by season (newest first), province, or school, laid out in one to three columns by window width, each showing its short name (such as "Xi'an") and date, plus your VP status where you have one. The grouping comes entirely from the standings sources; contests without one are filed under **Other** by year. Same-named types from several sources are shown together.
- **Search**: The search field on the right searches every type and groups results as "type › season".
- **Folded warmups**: A contest's warmup round is folded under it; switch between **Contest** and **Warmup** on the contest page.
- **Spoiler-free contest page**: The contest page shows only the full title, date, duration, and problem count, followed by your past VPs of that contest, with **Start VP** and **View standings** side by side. A running VP adds a **Continue VP** row at the top of the browse page.
- **Back where you were**: The contest page, final standings, and a VP each return one level with the **←** at the top left. Switching to another section and back to **Standings** returns to the same page and scroll position, and a running VP keeps its clock.

### Final Standings & Open Protocols

- **One high-density scoreboard**: Final standings, a running VP, and its review share the same table. A single `#` column shows the official rank, with `*` for unofficial teams; **Official only** is on by default and hides them. Cells use text color alone: green for accepted, red for rejected, and gray for pending after the freeze. Gold, silver, and bronze appear as a bar at the row start and a cutoff line under the last medalist of each tier. Problem headers show the label and solve count, and first solves are highlighted. In a narrow window the problem columns scroll sideways while rank and team stay pinned on the left. Filter instantly by team or organization, and press a team row to see its submission timeline in a side panel. Final standings use the original contest rules.
- **Three Native Open Protocols**:
  - **RankLand (`.srk.json`)**: Import local `.srk.json` files directly, subscribe to remote HTTPS `.srk.json` endpoints, or fetch on demand via official directory index plugins.
  - **XCPCIO Static Protocol**: Subscribe to XCPCIO-compatible HTTPS mirrors (`contest_list.json` + `config.json`/`team.json`/`run.json`) or import local XCPCIO directories and `.zip` archives.
  - **CLICS Contest API**: Connect to read-only HTTPS REST endpoints (such as DOMjudge `/api/v4`) or import local CLICS Contest Package directories and `.zip` archives.
- **Local Import & Guardrails**: Choose **Import from file** on the standings page of the **Add** / **Manage Sources** dialog, or run `xcpc info board import-local <path>`, to auto-detect `.srk.json`, XCPCIO directories/ZIPs, and CLICS directories/ZIPs; the imported contest opens on its contest page. Remote fetches enforce `https://` (loopback exempt), and both remote payloads and local ZIP extraction enforce strict size caps and Zip Slip protection.
- **Compressed Cache & Cleanup**: Full team and run payloads are stored as compressed files under `<dataDir>/board_cache/` to keep `info.db` compact. Clear cached board payloads at any time from **Manage Sources** or via `xcpc info board clear-cache` without affecting saved VP history or review notes.

### Local VP: Anti-Spoiler 5-Hour Simulation

- **One-click start**: **Start VP** begins immediately with the original contest rules and a simulated last-hour freeze, reusing your last team name. Use the **Options** menu next to it to switch the scoring ruleset (original, ICPC, or CCPC 2026) or turn the freeze off.
- **Clock & live standings**: The header shows elapsed / total time over a thin progress line whose freeze window is tinted. Pause and resume are in the header; playback speed (`1× / 2× / 5× / 10×`) and ±5-minute corrections are in the `⋯` menu. Standings include only runs up to the current elapsed time, with your team pinned on top along with its gap to the next medal cutoff. Press your team name to rename it.
- **Zero-dependency manual scoring**: Press a problem cell in your pinned row to open a popover that records `+AC` / `+WA` at the current elapsed time and lists that problem's earlier runs for editing or deletion. Keyboard: a problem letter opens its popover, `Enter` records AC, `W` records WA.
- **Post-VP Review & Training Sync**:
  - The VP ends by itself when time is up; press **End** and confirm to finish early. The scoreboard then unfreezes, one summary line shows your final rank, medal, solved count, and penalty, and numbered badges on the problem headers give the **recommended upsolve order** by real contest solve rate. Review notes live in a side panel and save automatically.
  - Click **Sync to training log** (or run `xcpc info vp sync-training <session-id>`) to atomically append AC, attempted, and recommended upsolve entries to the active workspace's `training/logs.jsonl` (disabled with a clear explanation when no workspace is open or in `--read-only` mode).

---

## Offline Algorithm Wiki & Knowledge Packs

The **Wiki** view turns local open-source algorithm repositories and personal Markdown notes into an offline, millisecond-searchable reference book with personal notes and Skill Tree / Algorithm Snippets / MCP linkages — with zero Python, MkDocs, or Node.js runtime dependencies.

### Dual-Track Content Sources & Licensing

- **Install `knowledge_pack` Plugins from Extensions (Recommended) & Standalone Packs**: Browse and install pure declarative `knowledge_pack` plugins from Extensions (zero JavaScript, exempt from `pending_trust` prompts). Enabling a plugin indexes it immediately with a direct **Open Wiki** action; disabling or uninstalling removes it from the index while keeping your notes intact for seamless re-attachment. You can also import standalone `.kpack.tar.zst` archives from **Manage Libraries**. Each pack enforces a **64 MiB** size cap (`xcpc info wiki pack-build` automatically splits large bitmaps into a companion `*-media.kpack.tar.zst` archive when exceeded). CC BY-SA 4.0 and NonCommercial packs require full TASL attribution (`title`, `author`, `source`, `license_url`) plus a `LICENSE` file and render a fixed attribution footer on every article.
- **Direct Local Directory Mount**: Mount a local `git clone --depth=1` checkout of OI-wiki, CP-Algorithms, or your own Markdown notes directory directly (or run `xcpc info wiki mount <dir>`). The engine reads the directory without copying or writing back to upstream files; after running `git pull`, the Wiki syncs incrementally in the background when opened, and **Manage Libraries** (top right) syncs on demand. Folders with no Markdown pages are not mounted. If a mounted folder is moved or deleted, its index stays readable and **Manage Libraries** marks it **Folder not found**; **Locate** points it at the new location while keeping your notes and skill links. The first mount of a large repository shows indexing progress in the bottom-right corner.
- **Custom Skill Tree Mapping**: Knowledge packs can declare `skill_map_file` in `pack.toml` (or place `xcpc-skills.toml` in a local mounted folder) with `[[links]]` entries targeting any skill node ID. You can also bind or unlink pages from both sides—either via **Link skill** in the Wiki article header, **Link page** in the Skill Tree node inspector, or `xcpc info wiki link|unlink`—with priority `user > pack > builtin`.

### Pure-Rust Offline Parsing & Rendering

- **Tolerant Navigation Parsing**: Natively parses `mkdocs.yml` (safely ignoring Python-specific tags), `zensical.toml`, `literate-nav` (`navigation.md` / `SUMMARY.md`), and flat directory trees.
- **Static Markdown Extensions**: Safely expands `--8<--` snippet inclusions (strictly confined to the pack directory with cycle/depth guards and zero remote URL fetching), shows `!!!` admonitions as tinted callouts and `???` / `???+` as disclosures (`???+` open by default), and switches `===` tabbed code blocks together across a page by label; footnotes, tables, and syntax-highlighted code render natively.
- **Offline Math & Asset Sandbox**: Inline and display formulas are typeset offline by the built-in KaTeX engine, appear together with the text on the baseline, and copy back as their `$…$` source; a formula that cannot be typeset shows its source in place without affecting the article. Local static images are validated against path traversal; remote `http://` / `https://` images are never loaded automatically and show an **External image not loaded** card that can open them in the browser.

### Three-Layer Hybrid Search & Incremental Sync

- **Short-to-Long Query Recall**: Combines instant title and competitive-programming alias routing (e.g., `DP`, `BIT`, `SAM`), an external-content FTS5 `trigram` body index, and a pre-tokenized CJK bigram / ASCII short-term index for millisecond recall from single characters to full phrases.
- **One Row per Page**: Results are grouped by page across every library and ranked by exact title, alias, title prefix, title substring, section heading, then body matches. Section hits show the section path and how many other sections matched; body hits show an excerpt with the query in bold; opening a result jumps to the matched section.
- **Incremental Sync & Refactor-Resilient Identity**: Incremental sync short-circuits unchanged files via metadata and SHA-256 hashes while tracking `--8<--` reverse dependencies. `<dataDir>/info.db` maintains logical `doc_uid` identities and transitive upstream redirect chains so personal notes and skill links survive upstream directory reorganizations.

### Reading Workflow, Personal Notes & Bidirectional Linkages

- **Multi-Tab & Keyboard Flow**: Supports multi-tab browsing (`Ctrl+T` / `Ctrl+W`; the tab strip appears with two or more tabs), and a new tab lists recently read pages. In-page find (`Ctrl+F` / `/`) floats over the top-right corner of the page, with `Enter` / `Shift+Enter` moving between matches; `[` / `]` open the previous / next page of the contents. The contents sidebar expands to and highlights the page shown; in narrow windows it collapses and floats over the page when opened. The **Wiki** group of the global Command Palette (`Ctrl+K`) supports Zeal/Dash-style prefix routing: `oi:` (OI-wiki), `cp:` (CP-Algorithms), `note:` (personal notes), and `skill:` (skill nodes).
- **Personal Notes**: Keep notes in **My note** at the end of each page; notes save automatically to `<dataDir>/info.db` without ever modifying upstream files, and the toolbar's note button jumps straight to them.
- **Skill Tree Linkage**: Article headers display linked Skill Tree nodes (with proficiency once above 0%; clicking jumps to **Training → Progression**), and the Skill Tree node inspector opens the associated wiki page at the linked section.
- **Algorithm Snippets Linkage**: Code blocks offer **Copy** and **Save as Snippet Draft** actions on hover; that writes to `snippets/drafts/` in the active workspace with header metadata (`skill_node_id`, `xcpc-wiki://` backlink, upstream URL, and CC BY-SA 4.0 attribution). Linked snippets in the **Snippets** space can jump back to the corresponding offline wiki article in one click.

---

## Three-Tier Extensible Sources

The Core ships with no hardcoded third-party directory or default RSS list. Through the **Manage Sources** modal, `xcpc info` CLI, or plugin repositories, you can combine three source tiers:

### 1. Native Standard Sources (No Plugin Required)

- **Standard Feeds**: Subscribe directly to **RSS 2.0**, **Atom 1.0**, and **JSON Feed 1.1** URLs (with automatic UTF-8 / GBK / GB18030 encoding detection and relative-URL resolution).
- **OPML 2.0 Import & Export**: Bulk-import standard feeds from `.opml` files (with automatic deduplication and HTTPS validation), or export your native `feed_url` sources back to OPML 2.0.
- **Remote / Local Navigation Manifests (TOML / JSON)**: Subscribe to an HTTPS static manifest or load a local TOML/JSON file (up to 2 MiB, 64 categories, and 1,000 entries), supporting both `grid` and `table` category layouts and structured copy/detail fields:

```toml
schema_version = 1
name = { zh = "XCPC 常用资源", en = "XCPC Resource Directory" }

[[categories]]
id = "oj"
name = { zh = "评测平台", en = "Online Judges" }
order = 10
layout = "grid" # default "grid", optional "table"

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
copy_value = "123456789"                                    # at least one of url or copy_value is required (copy_value <= 256 chars)
copy_label = { zh = "复制群号", en = "Copy ID" }            # optional
meta = "QQ"                                                 # optional
note = { zh = "需备注学校与姓名", en = "Include school & name" } # optional
detail = { zh = "入群规则与管理员说明……", en = "Group rules..." } # optional (<= 4096 chars), expands inline in table rows
tags = ["icpc", "qq"]
```

### 2. Pure Declarative Feed Descriptors (No Trust Prompt)

For official announcement pages or public JSON endpoints that lack a standard RSS feed, a non-Turing-complete TOML/JSON descriptor maps a single read-only HTTPS GET response into standard feed items without executing any script. When bundled in a plugin via `[[declarative_feeds]]` with no sensitive permissions, it **does not trigger a trust prompt**:

```toml
schema_version = 1
id = "example-announcements"
name = { zh = "赛事公告", en = "Contest Announcements" }
url = "https://example.org/news"
mode = "html"                  # "html" or "json"
ttl_seconds = 3600

[extract]
item_selector = "table.news tbody tr"   # HTML CSS selector, or dotted JSON path
title = "td:nth-child(1) a"             # supports @attr attribute extraction
url = "td:nth-child(1) a@href"
published_at = "td:nth-child(2)"        # optional: ISO-8601 / YYYY-MM-DD / Unix seconds
summary = "td:nth-child(3)"             # optional
```

Guardrails: single `https://` (loopback exempt) read-only GET request, descriptor file `≤ 256 KiB`, response body `≤ 2 MiB`, and at most `100` extracted items per fetch.

### 3. Info Source Plugins (`info_source` Capability)

When you want to distribute curated navigation packs, declarative extraction descriptors, or dynamic QuickJS API aggregators, install or author an `info_source` plugin:

- **Declarative-Only Plugins** (`[[nav_packs]]` and/or `[[declarative_feeds]]` with no sensitive permissions): Require no `index.js` and activate immediately without a trust prompt.
- **QuickJS Dynamic Sources** (`[[info_feeds]]` / `nav_dynamic = true` / `[[board_sources]]`): Declare `[permissions].domains`, require explicit user trust, and run `fetchInfoFeed`, `fetchInfoNav`, `fetchBoardIndex`, and `fetchBoardContest` inside the QuickJS sandbox without filesystem or DOM access.

See [OJ Sources, Info Sources & Extensions](../plugins/oj-and-extensions.md) for manifest fields and SDK contracts.

---

## Hiding the Info Space per Workspace

In authoring-only or shared workspaces where you do not want the **Info** entry in the left navigation rail, disable it in `workspace.toml`:

```toml
# workspace.toml
info = false
```

- When omitted or set to `true`, the Info space is shown by default.
- Setting `info = false` hides the **Info** slot in the navigation rail and shifts subsequent space shortcuts accordingly; it only affects the current workspace and preserves your global `<dataDir>/info.db` subscriptions and starred items.

---

## Next Steps

- Manage sources, sync feeds, inspect scoreboards, run local VP sessions, manage offline wikis, and import/export OPML from the terminal: [CLI Reference](../cli-mcp/cli.md)
- Query cached feeds, directory entries, scoreboards, VP sessions, and offline algorithm wikis from AI agents via 12 read-only tools: [MCP Server](../cli-mcp/mcp.md)
- Build custom `info_source` or `knowledge_pack` plugins: [OJ Sources, Info Sources & Extensions](../plugins/oj-and-extensions.md)
