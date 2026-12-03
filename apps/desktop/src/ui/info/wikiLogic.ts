// Pure logic for Phase 9C Offline Algorithm Wiki:
// - Wiki Markdown block & inline parser (admonitions, tabbed blocks, xcpc-wiki://, xcpc-asset://,
//   blocked remote image placeholders, display/inline math)
// - Command Palette prefix router (`oi:`, `cp:`, `note:`, `skill:`)
// - Multi-tab management, TOC breadcrumb resolution, in-page search counting
// - Math preview LRU cache & asset data-URI conversion

import type { WikiAssetPayload, WikiNavNode, WikiPack } from "./types";

// ── URI Parsers ──────────────────────────────────────────────────────────────

export interface ParsedWikiUri {
  packId: string;
  relPath: string;
  anchor?: string;
}

export interface ParsedAssetUri {
  packId: string;
  relPath: string;
}

/** Parses `xcpc-wiki://<pack_id>/<rel_path>[#<anchor>]`. */
export function parseWikiUri(raw: string | null | undefined): ParsedWikiUri | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("xcpc-wiki://")) return null;
  const rest = trimmed.slice("xcpc-wiki://".length);
  const hashIdx = rest.indexOf("#");
  const withoutHash = hashIdx >= 0 ? rest.slice(0, hashIdx) : rest;
  const anchor = hashIdx >= 0 ? decodeURIComponentSafe(rest.slice(hashIdx + 1)) : undefined;
  const slashIdx = withoutHash.indexOf("/");
  if (slashIdx <= 0) return null;
  const packId = withoutHash.slice(0, slashIdx).trim();
  const relPath = withoutHash.slice(slashIdx + 1).trim();
  if (!packId || !relPath) return null;
  return { packId, relPath, anchor: anchor || undefined };
}

/** Parses `xcpc-asset://<pack_id>/<rel_path>`. */
export function parseAssetUri(raw: string | null | undefined): ParsedAssetUri | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("xcpc-asset://")) return null;
  const rest = trimmed.slice("xcpc-asset://".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0) return null;
  const packId = rest.slice(0, slashIdx).trim();
  const relPath = rest.slice(slashIdx + 1).trim();
  if (!packId || !relPath) return null;
  return { packId, relPath };
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Extracts all unique `xcpc-wiki://` references embedded in snippet notes or metadata text. */
export function extractWikiRefsFromText(text: string | null | undefined): ParsedWikiUri[] {
  if (!text) return [];
  const out: ParsedWikiUri[] = [];
  const seen = new Set<string>();
  const re = /xcpc-wiki:\/\/[^\s)\]"'<>]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const parsed = parseWikiUri(m[0]);
    if (!parsed) continue;
    const key = `${parsed.packId}/${parsed.relPath}#${parsed.anchor ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
  }
  return out;
}

// ── Command Palette Prefix Routing ───────────────────────────────────────────

export type WikiPalettePrefix =
  | { mode: "pack"; packHint: "oi" | "cp"; query: string }
  | { mode: "note"; query: string }
  | { mode: "skill"; query: string };

/**
 * Parses Zeal/Dash-style prefixes in the global command palette:
 * `oi:<q>`, `cp:<q>`, `note:<q>`, `skill:<q>`.
 */
export function parseWikiPalettePrefix(rawQuery: string): WikiPalettePrefix | null {
  const trimmed = rawQuery.trimStart();
  const match = trimmed.match(/^(oi|cp|note|skill):(.*)$/i);
  if (!match) return null;
  const prefix = match[1].toLowerCase();
  const query = match[2].trim();
  if (prefix === "oi") return { mode: "pack", packHint: "oi", query };
  if (prefix === "cp") return { mode: "pack", packHint: "cp", query };
  if (prefix === "note") return { mode: "note", query };
  return { mode: "skill", query };
}

/** Resolves a pack prefix hint (`oi` or `cp`) against mounted packs. */
export function resolvePackIdByHint(packs: readonly WikiPack[], hint: "oi" | "cp"): string | null {
  if (packs.length === 0) return null;
  const needles =
    hint === "oi"
      ? ["oi-wiki", "oiwiki", "oi_wiki", "oi wiki"]
      : ["cp-algorithms", "cpalgorithms", "cp_algorithms", "cp-algo", "e-maxx"];
  for (const p of packs) {
    const hay = `${p.pack_id} ${p.name} ${p.upstream_repo ?? ""}`.toLowerCase();
    if (needles.some((n) => hay.includes(n))) {
      return p.pack_id;
    }
  }
  return null;
}

// ── Wiki Markdown Block & Inline Parser ──────────────────────────────────────

export type WikiMdBlock =
  | { type: "heading"; level: number; text: string; anchor: string }
  | { type: "paragraph"; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "math"; formula: string }
  | { type: "local_image"; alt: string; packId: string; relPath: string }
  | { type: "blocked_image"; label: string; url?: string }
  | { type: "admonition"; kind: string; state: "static" | "open" | "closed"; title: string; blocks: WikiMdBlock[] }
  | { type: "tabs"; items: { label: string; blocks: WikiMdBlock[] }[] }
  | { type: "hr" };

export type WikiMdInlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "italic"; value: string }
  | { type: "code"; value: string }
  | { type: "math"; value: string }
  | { type: "link"; label: string; url: string }
  | { type: "wiki_link"; label: string; packId: string; relPath: string; anchor?: string }
  | { type: "local_image"; alt: string; packId: string; relPath: string }
  | { type: "blocked_image"; label: string; url?: string };

const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const STANDALONE_ASSET_IMG_RE = /^!\[([^\]]*)\]\((xcpc-asset:\/\/[^\s)]+)\)$/;
const STANDALONE_REMOTE_IMG_RE = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/;
const STANDALONE_BLOCKED_MARKER_RE = /^\[(?:离线占位图|Offline Image):\s*([^\]]*)\]$/i;
const ADMONITION_START_RE =
  /^<!--\s*xcpc-admonition\s+kind="([^"]*)"\s+state="([^"]*)"\s+title="([^"]*)"\s*-->$/;
const TAB_START_RE = /^<!--\s*xcpc-tab\s+label="([^"]*)"\s*-->$/;
const RAW_ADMONITION_RE = /^(!{3}|\?{3}\+?)\s*([a-zA-Z0-9_-]+)(?:\s+"([^"]*)")?\s*$/;
const RAW_TAB_RE = /^===\s+"([^"]+)"\s*$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => c.trim());
}

/** Compatible with `wiki_parser.rs` `uslugify` for Chinese/ASCII headings. */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function stripIndentedBlock(lines: string[], startIdx: number): { inner: string[]; nextIdx: number } {
  const inner: string[] = [];
  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      inner.push("");
      i++;
      continue;
    }
    if (line.startsWith("    ")) {
      inner.push(line.slice(4));
      i++;
      continue;
    }
    if (line.startsWith("\t")) {
      inner.push(line.slice(1));
      i++;
      continue;
    }
    break;
  }
  while (inner.length > 0 && inner[inner.length - 1] === "") {
    inner.pop();
  }
  return { inner, nextIdx: i };
}

function unwrapAdmonitionInner(rawLines: string[], collapsible: boolean): string {
  const trimmed = [...rawLines];
  if (collapsible) {
    // Strip `<details>` / `<details open>`, `<summary>...</summary>`, and trailing `</details>`
    if (trimmed.length > 0 && /^<details\b[^>]*>$/i.test(trimmed[0].trim())) {
      trimmed.shift();
    }
    if (trimmed.length > 0 && /^<summary>.*<\/summary>$/i.test(trimmed[0].trim())) {
      trimmed.shift();
    }
    while (trimmed.length > 0 && trimmed[trimmed.length - 1].trim() === "") {
      trimmed.pop();
    }
    if (trimmed.length > 0 && /^<\/details>$/i.test(trimmed[trimmed.length - 1].trim())) {
      trimmed.pop();
    }
    return trimmed.join("\n");
  }
  // Static admonition emitted as `> **title**\n>\n> body`
  const unquoted = trimmed.map((l) => {
    const t = l.trimStart();
    if (t.startsWith("> ")) return t.slice(2);
    if (t === ">") return "";
    return l;
  });
  if (unquoted.length > 0 && /^\*\*.*\*\*$/.test(unquoted[0].trim())) {
    unquoted.shift();
    if (unquoted.length > 0 && unquoted[0].trim() === "") {
      unquoted.shift();
    }
  }
  return unquoted.join("\n");
}

/**
 * Parses `WikiDoc.body_md` (produced by the 5-stage Rust wiki parser, or raw MkDocs Markdown)
 * into structured blocks for the desktop offline reader.
 */
export function parseWikiMarkdownBlocks(raw: string): WikiMdBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: WikiMdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Pre-transformed `<!-- xcpc-tabs -->` block from Rust Stage 3
    if (trimmed === "<!-- xcpc-tabs -->") {
      i++;
      const items: { label: string; blocks: WikiMdBlock[] }[] = [];
      let depth = 1;
      while (i < lines.length && depth > 0) {
        const cur = lines[i].trim();
        if (cur === "<!-- /xcpc-tabs -->") {
          depth--;
          i++;
          break;
        }
        const tabMatch = cur.match(TAB_START_RE);
        if (tabMatch) {
          const label = tabMatch[1] || "Tab";
          i++;
          const tabBody: string[] = [];
          let tabDepth = 1;
          while (i < lines.length && tabDepth > 0) {
            const innerTrim = lines[i].trim();
            if (TAB_START_RE.test(innerTrim)) {
              tabDepth++;
              tabBody.push(lines[i]);
            } else if (innerTrim === "<!-- /xcpc-tab -->") {
              tabDepth--;
              if (tabDepth === 0) {
                i++;
                break;
              }
              tabBody.push(lines[i]);
            } else {
              tabBody.push(lines[i]);
            }
            i++;
          }
          items.push({ label, blocks: parseWikiMarkdownBlocks(tabBody.join("\n")) });
          continue;
        }
        i++;
      }
      if (items.length > 0) {
        blocks.push({ type: "tabs", items });
      }
      continue;
    }

    // 2. Pre-transformed `<!-- xcpc-admonition ... -->` block from Rust Stage 3
    const admMatch = trimmed.match(ADMONITION_START_RE);
    if (admMatch) {
      const kind = admMatch[1] || "note";
      const stateRaw = admMatch[2];
      const state: "static" | "open" | "closed" =
        stateRaw === "open" || stateRaw === "closed" ? stateRaw : "static";
      const title = admMatch[3] || kind;
      i++;
      const innerLines: string[] = [];
      let depth = 1;
      while (i < lines.length && depth > 0) {
        const curTrim = lines[i].trim();
        if (ADMONITION_START_RE.test(curTrim)) {
          depth++;
          innerLines.push(lines[i]);
        } else if (curTrim === "<!-- /xcpc-admonition -->") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
          innerLines.push(lines[i]);
        } else {
          innerLines.push(lines[i]);
        }
        i++;
      }
      const unwrapped = unwrapAdmonitionInner(innerLines, state !== "static");
      blocks.push({
        type: "admonition",
        kind,
        state,
        title,
        blocks: parseWikiMarkdownBlocks(unwrapped),
      });
      continue;
    }

    // 3. Raw MkDocs tabbed block `=== "Label"` (fallback if un-transformed)
    const rawTabMatch = line.match(RAW_TAB_RE);
    if (rawTabMatch) {
      const items: { label: string; blocks: WikiMdBlock[] }[] = [];
      while (i < lines.length) {
        const tm = lines[i].match(RAW_TAB_RE);
        if (!tm) break;
        const label = tm[1];
        i++;
        const { inner, nextIdx } = stripIndentedBlock(lines, i);
        i = nextIdx;
        items.push({ label, blocks: parseWikiMarkdownBlocks(inner.join("\n")) });
        let peek = i;
        while (peek < lines.length && lines[peek].trim() === "") peek++;
        if (peek < lines.length && RAW_TAB_RE.test(lines[peek])) {
          i = peek;
          continue;
        }
        break;
      }
      if (items.length > 0) blocks.push({ type: "tabs", items });
      continue;
    }

    // 4. Raw MkDocs admonition `!!!` / `???` / `???+` (fallback if un-transformed)
    const rawAdmMatch = line.match(RAW_ADMONITION_RE);
    if (rawAdmMatch) {
      const marker = rawAdmMatch[1];
      const kind = rawAdmMatch[2] || "note";
      const title = rawAdmMatch[3] ?? kind;
      const state: "static" | "open" | "closed" =
        marker === "???" ? "closed" : marker === "???+" ? "open" : "static";
      i++;
      const { inner, nextIdx } = stripIndentedBlock(lines, i);
      i = nextIdx;
      blocks.push({
        type: "admonition",
        kind,
        state,
        title,
        blocks: parseWikiMarkdownBlocks(inner.join("\n")),
      });
      continue;
    }

    // Skip standalone HTML comments
    if (trimmed.startsWith("<!--") && trimmed.endsWith("-->")) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})([\w.+-]*)/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const language = fenceMatch[2] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const t = lines[i].trim();
        if (t.startsWith(fenceChar.repeat(fenceLen)) && t.replace(new RegExp(`^${fenceChar}+`), "").trim() === "") {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    // Display math block $$ ... $$
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        blocks.push({ type: "math", formula: trimmed.slice(2, -2).trim() });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);
      i++;
      while (i < lines.length) {
        const ml = lines[i].trim();
        if (ml.endsWith("$$")) {
          const lastRest = ml.slice(0, -2).trim();
          if (lastRest) mathLines.push(lastRest);
          i++;
          break;
        }
        mathLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: "math", formula: mathLines.join("\n").trim() });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const text = headingMatch[2].trim();
      blocks.push({ type: "heading", level: headingMatch[1].length, text, anchor: slugifyHeading(text) });
      i++;
      continue;
    }

    // Standalone local asset image `![alt](xcpc-asset://...)`
    const assetImgMatch = trimmed.match(STANDALONE_ASSET_IMG_RE);
    if (assetImgMatch) {
      const parsed = parseAssetUri(assetImgMatch[2]);
      if (parsed) {
        blocks.push({ type: "local_image", alt: assetImgMatch[1].trim(), packId: parsed.packId, relPath: parsed.relPath });
        i++;
        continue;
      }
    }

    // Standalone blocked remote image `![alt](http(s)://...)` or `[离线占位图: ...]`
    const remoteImgMatch = trimmed.match(STANDALONE_REMOTE_IMG_RE);
    if (remoteImgMatch) {
      blocks.push({
        type: "blocked_image",
        label: remoteImgMatch[1].trim() || remoteImgMatch[2].trim(),
        url: remoteImgMatch[2].trim(),
      });
      i++;
      continue;
    }
    const blockedMarkerMatch = trimmed.match(STANDALONE_BLOCKED_MARKER_RE);
    if (blockedMarkerMatch) {
      blocks.push({ type: "blocked_image", label: blockedMarkerMatch[1].trim() || "image" });
      i++;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && !lines[i].trim().startsWith("```")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ type: "blockquote", lines: qLines });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push({ type: "list", ordered: true, items });
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith("```") ||
        next.startsWith("~~~") ||
        next.startsWith("$$") ||
        next.startsWith("<!--") ||
        /^#{1,6}\s+/.test(next) ||
        next.startsWith(">") ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^(?:---+|\*\*\*+|___+)$/.test(next) ||
        STANDALONE_ASSET_IMG_RE.test(next) ||
        STANDALONE_REMOTE_IMG_RE.test(next) ||
        STANDALONE_BLOCKED_MARKER_RE.test(next) ||
        RAW_ADMONITION_RE.test(lines[i]) ||
        RAW_TAB_RE.test(lines[i]) ||
        (next.includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

const WIKI_INLINE_RE =
  /!\[([^\]]*)\]\((xcpc-asset:\/\/[^\s)]+)\)|!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[(?:离线占位图|Offline Image):\s*([^\]]*)\]|\[([^\]]+)\]\((xcpc-wiki:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\$([^$\n]+)\$|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

/** Splits inline Wiki Markdown into rich tokens including `xcpc-wiki://` and `xcpc-asset://`. */
export function parseWikiInlineTokens(text: string): WikiMdInlineToken[] {
  const tokens: WikiMdInlineToken[] = [];
  let lastIndex = 0;
  WIKI_INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = WIKI_INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      const parsed = parseAssetUri(match[2]);
      if (parsed) {
        tokens.push({ type: "local_image", alt: match[1] ?? "", packId: parsed.packId, relPath: parsed.relPath });
      } else {
        tokens.push({ type: "text", value: match[0] });
      }
    } else if (match[4] !== undefined) {
      tokens.push({ type: "blocked_image", label: (match[3] ?? "").trim() || match[4], url: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ type: "blocked_image", label: match[5].trim() || "image" });
    } else if (match[7] !== undefined) {
      const parsed = parseWikiUri(match[7]);
      if (parsed) {
        tokens.push({
          type: "wiki_link",
          label: match[6] ?? parsed.relPath,
          packId: parsed.packId,
          relPath: parsed.relPath,
          anchor: parsed.anchor,
        });
      } else {
        tokens.push({ type: "text", value: match[0] });
      }
    } else if (match[9] !== undefined) {
      tokens.push({ type: "link", label: match[8] ?? match[9], url: match[9] });
    } else if (match[10] !== undefined) {
      tokens.push({ type: "code", value: match[10] });
    } else if (match[11] !== undefined) {
      tokens.push({ type: "math", value: match[11] });
    } else if (match[12] !== undefined) {
      tokens.push({ type: "bold", value: match[12] });
    } else if (match[13] !== undefined) {
      tokens.push({ type: "italic", value: match[13] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens.length > 0 ? tokens : [{ type: "text", value: text }];
}

// ── Multi-Tab & Breadcrumb Helpers ───────────────────────────────────────────

export interface WikiTab {
  id: string;
  docUid: string | null;
  packId: string | null;
  title: string;
  anchor?: string | null;
}

let tabCounter = 1;

export function createEmptyWikiTab(untitledLabel: string, packId: string | null = null): WikiTab {
  return {
    id: `wtab-${tabCounter++}`,
    docUid: null,
    packId,
    title: untitledLabel,
    anchor: null,
  };
}

export function openDocInTabs(
  tabs: readonly WikiTab[],
  activeTabId: string | null,
  target: { docUid: string; packId: string; title: string; anchor?: string | null },
  opts?: { newTab?: boolean },
): { tabs: WikiTab[]; activeTabId: string } {
  // Reuse existing tab if already open on the same docUid (unless explicitly opening a new tab)
  if (!opts?.newTab) {
    const existing = tabs.find((tb) => tb.docUid === target.docUid);
    if (existing) {
      const updated = tabs.map((tb) =>
        tb.id === existing.id
          ? { ...tb, title: target.title || tb.title, anchor: target.anchor ?? tb.anchor }
          : tb,
      );
      return { tabs: updated, activeTabId: existing.id };
    }
  }

  // Replace current tab if not requesting a new tab and active tab exists
  if (!opts?.newTab && activeTabId) {
    const idx = tabs.findIndex((tb) => tb.id === activeTabId);
    if (idx >= 0) {
      const next = tabs.map((tb, i) =>
        i === idx
          ? {
              ...tb,
              docUid: target.docUid,
              packId: target.packId,
              title: target.title,
              anchor: target.anchor ?? null,
            }
          : tb,
      );
      return { tabs: next, activeTabId };
    }
  }

  const created: WikiTab = {
    id: `wtab-${tabCounter++}`,
    docUid: target.docUid,
    packId: target.packId,
    title: target.title,
    anchor: target.anchor ?? null,
  };
  return { tabs: [...tabs, created], activeTabId: created.id };
}

export function closeWikiTab(
  tabs: readonly WikiTab[],
  activeTabId: string | null,
  closingId: string,
): { tabs: WikiTab[]; activeTabId: string | null } {
  const idx = tabs.findIndex((tb) => tb.id === closingId);
  if (idx < 0) return { tabs: [...tabs], activeTabId };
  const next = tabs.filter((tb) => tb.id !== closingId);
  if (next.length === 0) return { tabs: [], activeTabId: null };
  if (activeTabId !== closingId) return { tabs: next, activeTabId };
  const nextIdx = Math.min(idx, next.length - 1);
  return { tabs: next, activeTabId: next[nextIdx].id };
}

export interface WikiBreadcrumb {
  title: string;
  docUid?: string | null;
  relPath?: string | null;
}

/** Finds the path from the TOC root to the node matching `docUid` or `relPath`. */
export function buildWikiBreadcrumbs(
  nav: readonly WikiNavNode[],
  docUid: string | null | undefined,
  relPath: string | null | undefined,
): WikiBreadcrumb[] {
  if (!docUid && !relPath) return [];
  function dfs(nodes: readonly WikiNavNode[], trail: WikiBreadcrumb[]): WikiBreadcrumb[] | null {
    for (const node of nodes) {
      const nextTrail = [...trail, { title: node.title, docUid: node.doc_uid, relPath: node.rel_path }];
      if ((docUid && node.doc_uid === docUid) || (relPath && node.rel_path === relPath)) {
        return nextTrail;
      }
      if (node.children && node.children.length > 0) {
        const found = dfs(node.children, nextTrail);
        if (found) return found;
      }
    }
    return null;
  }
  return dfs(nav, []) ?? [];
}

/** Counts case-insensitive substring occurrences of `query` inside `text` for in-page find. */
export function countInPageMatches(text: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q || !text) return 0;
  const hay = text.toLowerCase();
  let count = 0;
  let pos = 0;
  while (pos <= hay.length - q.length) {
    const idx = hay.indexOf(q, pos);
    if (idx < 0) break;
    count++;
    pos = idx + q.length;
  }
  return count;
}

// ── Math Preview LRU Cache & Asset Conversion ────────────────────────────────

export interface CachedMathPreview {
  key: string;
  width: number;
  height: number;
  error?: string | null;
}

export class MathPreviewLruCache {
  private readonly maxEntries: number;
  private readonly map = new Map<string, CachedMathPreview>();

  constructor(maxEntries = 128) {
    this.maxEntries = Math.max(8, maxEntries);
  }

  makeKey(latex: string, display: boolean, dark: boolean, scale: number): string {
    return `${display ? "D" : "I"}:${dark ? "1" : "0"}:${scale.toFixed(2)}:${latex}`;
  }

  get(key: string): CachedMathPreview | undefined {
    const val = this.map.get(key);
    if (!val) return undefined;
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: string, val: CachedMathPreview): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, val);
  }

  get size(): number {
    return this.map.size;
  }
}

export const wikiMathCache = new MathPreviewLruCache(160);

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: readonly number[]): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triplet >> 18) & 63];
    out += BASE64_CHARS[(triplet >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? BASE64_CHARS[triplet & 63] : "=";
  }
  return out;
}

/** Converts a `WikiAssetPayload` returned by `infoWikiReadAsset` into an `<Image src>` data URI. */
export function assetPayloadToDataUri(payload: WikiAssetPayload | null | undefined): string | null {
  if (!payload) return null;
  if (payload.data_uri && payload.data_uri.startsWith("data:")) {
    return payload.data_uri;
  }
  const mime = payload.mime_type || "application/octet-stream";
  if (payload.base64) {
    return `data:${mime};base64,${payload.base64}`;
  }
  if (Array.isArray(payload.bytes) && payload.bytes.length > 0) {
    return `data:${mime};base64,${bytesToBase64(payload.bytes)}`;
  }
  return null;
}
