---
title: Info Hub (Feed & Directory)
---

# Info Hub (Feed & Directory)

The **Info** space (`Ctrl+5`, or `⌘+5` on macOS) provides a unified information hub for competitive programmers with two views: **Feed** for contest announcements, technical blogs, and community updates, and **Directory** for curated online judges, standings boards, official schedules, algorithm references, and personal bookmarks.

All cached data lives in the user-global database `<dataDir>/info.db` (shared across workspaces and completely isolated from problem repositories), accessed through the same Rust Core by the desktop app, the `xcpc info` CLI, and read-only MCP tools. The left navigation rail never displays unread red dots or numeric badges.

---

## Feed View

The **Feed** view uses a list-detail split layout with a built-in distraction-free reader:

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

## Directory View

The **Directory** view aggregates remote or local navigation manifests, plugin navigation packs, and personal links:

- **Search & Categories**: Instant filtering across title, description, URL, and tags, paired with category pills (`All`, each category, and `Personal Links`).
- **Pinned Section**: Hover any entry to pin it. When pinned entries exist, a dedicated pinned section appears at the top across all sources.
- **Personal Links**: Use **Add Link** in the toolbar to save custom URLs with editing, deletion, and pinning. Clicking any entry opens it directly in your system browser.

---

## Three-Tier Extensible Sources

The Core ships with no hardcoded third-party directory or default RSS list. Through the **Manage Sources** modal, `xcpc info` CLI, or plugin repositories, you can combine three source tiers:

### 1. Native Standard Sources (No Plugin Required)

- **Standard Feeds**: Subscribe directly to **RSS 2.0**, **Atom 1.0**, and **JSON Feed 1.1** URLs (with automatic UTF-8 / GBK / GB18030 encoding detection and relative-URL resolution).
- **OPML 2.0 Import & Export**: Bulk-import standard feeds from `.opml` files (with automatic deduplication and HTTPS validation), or export your native `feed_url` sources back to OPML 2.0.
- **Remote / Local Navigation Manifests (TOML / JSON)**: Subscribe to an HTTPS static manifest or load a local TOML/JSON file (up to 2 MiB, 64 categories, and 1,000 entries):

```toml
schema_version = 1
name = { zh = "XCPC 常用资源", en = "XCPC Resource Directory" }

[[categories]]
id = "oj"
name = { zh = "评测平台", en = "Online Judges" }
order = 10

[[entries]]
id = "codeforces"
category = "oj"
title = "Codeforces"
url = "https://codeforces.com"
description = { zh = "高频算法竞赛与题库平台", en = "Competitive programming contests and problemset" }
tags = ["contest", "rating"]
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
