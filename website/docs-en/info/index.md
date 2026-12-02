---
title: Info Hub (Directory & Feed)
---

# Info Hub (Directory & Feed)

The **Info** space (`Ctrl+5`, or `⌘+5` on macOS) provides a unified information hub for competitive programmers with two views in the top segmented bar — **Directory | Feed** (defaulting to **Directory**): **Directory** aggregates curated online judges, standings boards, official schedules, algorithm references, community groups, and personal entries, while **Feed** is an opt-in reader for blogs, technical columns, and community subscriptions.

All cached data lives in the user-global database `<dataDir>/info.db` (shared across workspaces and completely isolated from problem repositories), accessed through the same Rust Core by the desktop app, the `xcpc info` CLI, and read-only MCP tools. The left navigation rail never displays unread red dots or numeric badges.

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

- **Opt-In & Distraction-Free**: No feeds are pre-installed. When no feed sources are enabled, the view offers **Add Subscription** and **Import OPML**.
- **Filtering & Full-Text Search**: Filter by keyword (FTS5 full-text search), source, or status (`All` / `Unread` / `Starred`), and mark all matching items as read in one action.
- **Non-Blocking Refresh**: Opening the view silently refreshes enabled sources whose TTL has elapsed (concurrently) while rendering local cache immediately. Native HTTP sources send `If-None-Match` / `If-Modified-Since` conditional requests without a `Referer` header, skip reparsing when the SHA-256 response hash is unchanged, and apply exponential backoff per failing source.
- **Retention**: Items are merged by a stable deduplication key without overwriting existing read or starred flags. Each source keeps up to 200 unstarred items by default; **starred items are never automatically pruned**.
- **Sanitization & Privacy**: HTML and Markdown bodies are sanitized in the Rust Core into clean Markdown (preserving headings, tables, fenced code blocks, and math delimiters while stripping scripts and forms). **Remote images are never fetched automatically** — they render as clickable external-link placeholders. Outbound links allow only `http://` and `https://` schemes.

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
- **QuickJS Dynamic Sources** (`[[info_feeds]]` / `nav_dynamic = true`): Declare `[permissions].domains`, require explicit user trust, and run `fetchInfoFeed` / `fetchInfoNav` inside the QuickJS sandbox without filesystem or DOM access.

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

- Manage sources, sync feeds, and import/export OPML from the terminal: [CLI Reference](../cli-mcp/cli.md)
- Query cached feeds and directory entries from AI agents via 4 read-only tools: [MCP Server](../cli-mcp/mcp.md)
- Build custom `info_source` plugins: [OJ Sources, Info Sources & Extensions](../plugins/oj-and-extensions.md)
