---
title: OJ Sources & Extensions
---

# OJ Sources & Extensions

Beyond tools, typesetting templates, and training packs, XCPC Workstation lets you author **OJ source plugins** (`oj_source`) and **workflow extension points** (`commands`, `importer`, `exporter`) inside the QuickJS sandbox, with opt-in workspace read/write access and built-in host utilities (`host.render`, `host.archive`, `host.crypto`).

For scaffolding, hot reload, validation, and packaging commands, see the [Plugin Development Guide](./development.md).

---

## 1. OJ Source Plugins (`oj_source`)

Scaffold a minimal directory with `xcpc plugin init ./my-oj --kind oj` (or add `--vite` for TypeScript): `my-oj/{manifest.toml, index.js}`.

### Complete Runnable Example

#### `manifest.toml`

An `oj_source` plugin must explicitly whitelist allowed HTTPS hosts under `[permissions].domains` (`*` is forbidden). If the platform API requires an API token, also declare the `credentials` capability and `[[credentials]]` fields so secrets are stored in the OS credential store:

```toml
id = "example-oj"
name = "Example OJ"
version = "0.1.0"
description = "Sync Example OJ accounts, submissions, rating history, and upcoming contests"
entry = "index.js"
capabilities = ["oj_source", "credentials"]

[permissions]
domains = ["api.example-oj.org", "example-oj.org"]
workspace_read = false

[[credentials]]
key = "api_token"
label = "API Token"
description = "Optional: required for private submissions or higher rate limits"
secret = true
required = false
placeholder = "Paste token from platform account settings"
```

#### `index.js`

This example implements the core `oj_source` hooks using `host.http.fetch` (with `credentialHeader` injection) and `host.credentials.get`:

```js
function apiGet(path) {
  const hasToken = Boolean(host.credentials.get("api_token"));
  const res = host.http.fetch({
    url: "https://api.example-oj.org" + path,
    method: "GET",
    headers: { Accept: "application/json" },
    ...(hasToken
      ? { credentialHeader: { header: "Authorization", key: "api_token", prefix: "Bearer " } }
      : {}),
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Example OJ HTTP ${res.status} for ${path}`);
  }
  return JSON.parse(res.body);
}

function normalizeRating(raw) {
  if (raw == null || typeof raw !== "number" || !Number.isFinite(raw)) {
    return null;
  }
  return Math.round(raw);
}

function verify(ctx) {
  const handle = String((ctx && ctx.handle) || "").trim();
  if (!handle) {
    return { ok: false, message: "handle is required" };
  }
  try {
    const user = apiGet("/users/" + encodeURIComponent(handle));
    return { ok: true, handle: user.handle || handle };
  } catch (e) {
    return { ok: false, message: String(e && e.message ? e.message : e) };
  }
}

function syncAccount(ctx) {
  const handle = String((ctx && ctx.handle) || "").trim();
  const user = apiGet("/users/" + encodeURIComponent(handle));
  const ratings = apiGet("/users/" + encodeURIComponent(handle) + "/ratings");

  return {
    handle: user.handle || handle,
    rating: user.rating != null ? Number(user.rating) : null,
    max_rating: user.maxRating != null ? Number(user.maxRating) : null,
    rank: user.rank ? String(user.rank) : null,
    rating_history: ratings.map((row) => ({
      contest_id: String(row.contestId),
      contest_name: String(row.contestName || ""),
      rating_before: Number(row.oldRating || 0),
      rating_after: Number(row.newRating || 0),
      rank: row.rank != null ? Number(row.rank) : null,
      at: Number(row.updatedAtSec || 0),
    })),
  };
}

function syncSummary(ctx) {
  const handle = String((ctx && ctx.handle) || "").trim();
  const user = apiGet("/users/" + encodeURIComponent(handle));
  return {
    handle: user.handle || handle,
    solved_count: Number(user.solvedCount || 0),
    submission_count: user.submissionCount != null ? Number(user.submissionCount) : null,
    rating: user.rating != null ? Number(user.rating) : null,
    max_rating: user.maxRating != null ? Number(user.maxRating) : null,
    rank: user.rank ? String(user.rank) : null,
    solved_problem_keys: Array.isArray(user.solvedKeys) ? user.solvedKeys.map(String) : [],
  };
}

function syncSubmissions(ctx, cursor) {
  const handle = String((ctx && ctx.handle) || "").trim();
  const query = cursor ? "?after=" + encodeURIComponent(cursor) : "";
  const page = apiGet("/users/" + encodeURIComponent(handle) + "/submissions" + query);

  const submissions = (page.items || []).map((row) => {
    const rawRating = row.rating != null ? Number(row.rating) : null;
    return {
      submission_id: String(row.id),
      handle,
      contest_id: row.contestId != null ? String(row.contestId) : null,
      problem_index: row.problemIndex ? String(row.problemIndex) : null,
      problem_key: String(row.problemKey),
      problem_title: String(row.problemTitle || row.problemKey),
      problem_url: row.problemUrl ? String(row.problemUrl) : null,
      raw_rating: rawRating,
      normalized_rating: normalizeRating(rawRating),
      tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
      verdict: row.verdict === "OK" ? "AC" : String(row.verdict || "OTHER"),
      language: row.language ? String(row.language) : null,
      submitted_at: Number(row.submittedAtSec || 0),
    };
  });

  return {
    submissions,
    next_cursor: page.nextCursor != null ? String(page.nextCursor) : cursor || null,
  };
}

function fetchContests(_ctx) {
  const rows = apiGet("/contests?upcoming=1");
  return rows.map((row) => ({
    contest_id: String(row.id),
    name: String(row.name || ""),
    start_time: Number(row.startTimeSec || 0),
    duration_sec: Number(row.durationSec || 0),
    format: row.format ? String(row.format) : null,
    url: "https://example-oj.org/contests/" + row.id,
  }));
}

function parseProblemUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  const m = trimmed.match(/^https?:\/\/example-oj\.org\/problems\/([A-Za-z0-9_-]+)(?:[/?#].*)?$/i);
  if (!m) return null;
  return {
    platform: "example-oj",
    problem_id: m[1],
    url: trimmed,
  };
}

module.exports = {
  verify,
  syncAccount,
  syncSummary,
  syncSubmissions,
  fetchContests,
  normalizeRating,
  parseProblemUrl,
};
```

> See the built-in `crates/xcpc-plugin/plugins/codeforces/index.js` and `atcoder/index.js` for production examples of paginated retry, `TESTING`-verdict cursor protection, and HTML parsing.

### `oj_source` Hook Contract Reference

`xcpc plugin check` requires every `oj_source` plugin to export `normalizeRating` plus at least one of `syncSummary` or `syncAccount`. All other hooks are optional and detected dynamically by the host:

| Exported Function | Arguments | Return Shape | Purpose |
| :--- | :--- | :--- | :--- |
| `verify` | `ctx: { handle: string }` | `{ ok: boolean, handle?: string, message?: string }` | Verify that a handle exists and credentials are valid. |
| `syncAccount` | `ctx: { handle: string }` | `{ handle, rating?, max_rating?, rank?, rating_history: OjRatingChange[] }` | Sync account rank and full rating history; `OjRatingChange = { contest_id, contest_name, rating_before, rating_after, rank?, at }` (`at` in Unix seconds). |
| `syncSummary` | `ctx: { handle: string }` | `{ handle, solved_count, submission_count?, rating?, max_rating?, rank?, solved_problem_keys? }` | Lightweight summary sync (useful for platforms without paginated submission APIs). |
| `syncSubmissions` | `ctx: { handle: string }, cursor: string \| null` | `{ submissions: OjSubmission[], next_cursor?: string \| null }` | Incremental submission sync; `OjSubmission` fields: `submission_id`, `handle`, `contest_id?`, `problem_index?`, `problem_key`, `problem_title`, `problem_url?`, `raw_rating?`, `normalized_rating?`, `tags?`, `verdict` (`"AC" \| "WA" \| "TLE" \| "MLE" \| "RE" \| "CE" \| "PE" \| "OTHER"`), `language?`, `submitted_at` (Unix seconds). |
| `fetchContests` | `ctx: { handle: string }` | `OjContest[]` | Return upcoming or active contests; `OjContest = { contest_id, name, start_time, duration_sec, format?, url? }` (timestamps in seconds). |
| `normalizeRating` | `raw: number` | `number \| null` | Map platform-specific difficulty/rating to the normalized scale (`null` if unrated). |
| `parseProblemUrl` | `url: string` | `{ platform, problem_id, contest_id?, problem_index?, url } \| null` | Extract platform and problem ID from a URL. |
| `fetchProblem` | `ctx: { handle: string }, id: string` | `{ problem_id, title, url?, raw_rating?, normalized_rating?, tags?, statement_md?, samples? } \| null` | Optional: fetch problem metadata and samples by ID. |

### Testing & Trusting Locally

```bash
# 1. Validate export contracts and domain whitelist
xcpc plugin check ./my-oj

# 2. Invoke hooks directly inside the QuickJS sandbox
xcpc plugin test ./my-oj verify --args '{"handle":"alice"}'
xcpc plugin test ./my-oj syncSubmissions --args '[{"handle":"alice"}, null]'
xcpc plugin test ./my-oj parseProblemUrl --args '"https://example-oj.org/problems/P1001"'

# 3. Link locally and approve network/credential permissions
xcpc plugin link ./my-oj
xcpc plugin trust example-oj
```

---

## 2. Extension Points: `commands`, `importer`, `exporter`

A single plugin may declare multiple capabilities in `manifest.toml` and export the corresponding handlers from `index.js`.

### Command Palette (`commands`)

Declare `capabilities = ["commands"]` and `[[commands]]` (`context` accepts `"global"`, `"problem"`, or `"contest"`; default `"global"`):

```toml
capabilities = ["commands"]

[[commands]]
id = "count-problems"
title = "Count Workspace Problems"
context = "global"
```

Export `runCommand(commandId, ctx?)` returning a `PluginCommandAction`:

```js
function runCommand(commandId, _ctx) {
  if (commandId === "count-problems") {
    const problems = host.workspace.listProblems();
    return {
      type: "message",
      text: `Active workspace contains ${problems.length} problems`,
    };
  }
  return { type: "none" };
}

module.exports = { runCommand };
```

Supported `PluginCommandAction` variants:

| `type` | Additional Fields | Behavior |
| :--- | :--- | :--- |
| `"message"` | `text: string` | Shows a notification message in the desktop app. |
| `"open_tool"` | `plugin_id: string`, `tool_id?: string`, `initial_inputs?: unknown` | Opens the target tool plugin with an optional initial payload. |
| `"tool_result"` | `result: ToolExecutionResult` | Renders structured output blocks directly. |
| `"none"` | — | Completes silently. |

### Custom Importer (`importer`)

Declare `capabilities = ["importer"]` and `[[importers]]` (required: `id`, `name`; optional: `extensions: string[]`):

```toml
capabilities = ["importer"]

[[importers]]
id = "simple-json"
name = "Simple JSON Problem"
extensions = ["json"]
```

Export `importPackage(files, importerId?)`, where each `files[i]` is `{ name: string, content_base64: string, text?: string }`, returning an `ImportDraft` (`kind: "problem"` or `kind: "contest"`):

```js
function importPackage(files) {
  const first = files[0];
  if (!first || !first.text) {
    throw new Error("Expected a UTF-8 JSON file");
  }
  const data = JSON.parse(first.text);
  return {
    kind: "problem",
    id: data.id,
    title: data.title,
    statement_md: data.statement_md,
    editorial_md: data.editorial_md,
    tags: data.tags || [],
    time_limit: data.time_limit || "1000ms",
    memory_limit: data.memory_limit || "256MiB",
    samples: data.samples || [],
  };
}

module.exports = { importPackage };
```

### Custom Exporter (`exporter`)

Declare `capabilities = ["exporter"]` and `[[exporters]]` (required: `id`, `name`, `extension`):

```toml
capabilities = ["exporter"]

[[exporters]]
id = "markdown-bundle"
name = "Markdown Archive"
extension = "zip"
```

Export `exportPackage(ctx, exporterId?)` (`ctx: ExportContext` includes `kind: "problem" | "contest"`, `id`, `title`, `metadata`, `statement_md?`, `editorial_md?`, `samples?`, `pdf_base64?`, `problems?`), returning an `ExportOutput` (`{ files: [{ path, text?, content_base64? }], summary? }`):

```js
function exportPackage(ctx) {
  const zipBase64 = host.archive.createZip([
    { path: `${ctx.id}/statement.md`, text: ctx.statement_md || "" },
    { path: `${ctx.id}/meta.json`, text: JSON.stringify(ctx.metadata, null, 2) },
  ]);
  return {
    summary: `Packaged ${ctx.id}.zip`,
    files: [{ path: `${ctx.id}.zip`, content_base64: zipBase64 }],
  };
}

module.exports = { exportPackage };
```

---

## 3. Workspace Access & Host Utility APIs

### Workspace Read/Write (`workspace_read` / `workspace_write`)

Request only the minimum permissions needed in `manifest.toml`:

```toml
[permissions]
workspace_read = true
workspace_write = false
```

Declaring either permission triggers the `pending_trust` gate. **Security boundary**: plugins can never delete problems, contests, or algorithm snippets, nor unfreeze frozen contests; writes targeting a frozen contest are rejected by the Core.

| Permission | `host.workspace.*` (QuickJS sync) / `xcpc.workspace.*` (WebView async) | Purpose |
| :--- | :--- | :--- |
| `workspace_read` | `listProblems()` / `getProblem(id)` | List problem summaries or read full statement, editorial, and samples. |
| `workspace_read` | `listContests()` / `getContest(id)` | List contest summaries or read problem order and frozen status. |
| `workspace_read` | `listSnippets()` / `getSnippet(id)` | List or read Algorithm Snippets entries. |
| `workspace_read` | `listTrds()` / `getTrd(id)` | List or read Team Reference Document (TRD) configurations and sections. |
| `workspace_write` | `createProblem(input)` | Create a new problem (`id`, `title`, `tags?`, `difficulty?`, `rating?`, `time_limit?`, `memory_limit?`, `statement_md?`, `editorial_md?`, `samples?`). |
| `workspace_write` | `updateProblem(id, patch)` | Partially update problem metadata, statement, or editorial. |
| `workspace_write` | `setSamples(problemId, samples)` | Replace problem samples; returns `{ count }`. |
| `workspace_write` | `upsertSnippet(input)` | Create or update an Algorithm Snippet (`id`, `title`, `category?`, `tags?`, `language?`, `code?`, `notes?`, `time_complexity?`, `space_complexity?`, `description?`). |

### Built-in Typst & Math Rendering (`host.render`)

Available synchronously via `host.render` in QuickJS and asynchronously via `xcpc.render` in WebView tools (sandboxed; arbitrary filesystem reads are blocked):

```js
// 1. Render Typst source to SVG or PNG Base64
const typstOut = host.render.renderTypst("= Proof\n$a^2 + b^2 = c^2$", {
  format: "svg",   // "svg" | "png"
  scale: 2,        // PNG scale factor
  widthPt: 360,    // Optional content width in pt
  theme: "light",  // "light" | "dark"
});
// Returns: { svg?, pngBase64?, width, height }

// 2. Render LaTeX math
const mathOut = host.render.renderMath("\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}", {
  display: true,
  format: "png",
  scale: 2,
  theme: "dark",
});

// 3. Rasterize an SVG string to PNG Base64 or RGBA pixels (QuickJS only)
const pngBase64 = host.render.svgToPng("<svg .../>", 2);
const rgba = host.render.svgToRgba("<svg .../>", 2); // { width, height, rgba_base64 }
```

### ZIP Archives & Hashing (`host.archive` / `host.crypto`)

Designed for importers, exporters, and package verification; enforces Zip Slip path-traversal protection (rejects `..` or absolute entry paths):

```js
// Create an in-memory ZIP archive as Base64
const zipB64 = host.archive.createZip([
  { path: "problem.toml", text: 'title = "A + B"\n' },
  { path: "assets/fig.png", content_base64: pngBase64 },
]);

// Inspect and read ZIP entries
const entries = host.archive.listZip(zipB64); // [{ path, size, is_dir }]
const files = host.archive.readZip(zipB64, { paths: ["problem.toml"], asText: true });

// Compute SHA-256 hex digest ("utf8" default, or "base64")
const digestUtf8 = host.crypto.sha256("hello");
const digestBin = host.crypto.sha256(zipB64, "base64");
```

### Additional QuickJS Host Utilities

- `host.html.select(html, cssSelector)`: Parse HTML with CSS selectors; returns `[{ text, html, attrs }]`.
- `host.kv.get<T>(key)` / `host.kv.set(key, value)` / `host.kv.delete(key)`: Plugin-scoped key-value cache.
- `host.highlight(code, lang?)`: Built-in syntax tokenizer returning `{ language, lines: [{ tokens: [{ kind, text }] }] }`.
- `host.log(level, msg)`: Emit sandbox diagnostic logs (`"debug" | "info" | "warn" | "error"`).

---

## Further Reading

- [Plugin Development Guide](./development.md): SDK installation, scaffolding, hot reload, validation, packaging, and publishing.
- [Tool Plugins](./tool-plugins.md): Headless form tools and pure-Web `<WebView>` tools.
- [Security Boundaries & Trust Gate](./security.md): Domain whitelists, OS credential storage, `pending_trust`, and sandbox limits.
