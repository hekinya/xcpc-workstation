// Pure logic for Info Hub: JSON parsing, source classification, relative timestamps,
// safe URL validation, and cleaned Markdown block/inline tokenization for the reader.

import type { JsonReportResultJs } from "xcpc-workstation/native";
import { resolveLocalized } from "../i18n";
import type { InfoSource, NavCategoryGroup, NavEntry, SourceKind } from "./types";

export function parseInfoReport<T>(res: JsonReportResultJs | undefined | null, fallback: T): T {
  if (!res || !res.ok || !res.reportJson) return fallback;
  try {
    return JSON.parse(res.reportJson) as T;
  } catch {
    return fallback;
  }
}

export function isFeedSourceKind(kind: SourceKind): boolean {
  return kind === "feed_url" || kind === "declarative_feed" || kind === "plugin_feed";
}

export function isNavSourceKind(kind: SourceKind): boolean {
  return kind === "nav_url" || kind === "plugin_nav";
}

export function isPluginSourceKind(kind: SourceKind): boolean {
  return kind === "plugin_feed" || kind === "plugin_nav";
}

export function isNativeSource(src: InfoSource): boolean {
  return !src.plugin_id && !isPluginSourceKind(src.kind);
}

export function hasEnabledFeedSources(sources: readonly InfoSource[]): boolean {
  return sources.some((s) => s.enabled && isFeedSourceKind(s.kind));
}

export function hasRefreshableNavSources(sources: readonly InfoSource[]): boolean {
  return sources.some((s) => s.enabled && isNavSourceKind(s.kind));
}

export function isSafeExternalUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.startsWith("https://") || trimmed.startsWith("http://");
}

export function extractUrlHost(raw: string): string {
  const m = raw.trim().match(/^https?:\/\/([^/?#]+)/i);
  return m ? m[1] : raw.trim();
}

/** Formats a Unix timestamp (seconds) as a concise relative time string (`tabular-nums` friendly). */
export function formatRelativeTime(
  unixSecs: number | null | undefined,
  loc: "zh-CN" | "en",
  nowSecs: number = Math.floor(Date.now() / 1000),
): string {
  if (!unixSecs || unixSecs <= 0) return "";
  const diff = Math.max(0, nowSecs - unixSecs);
  const zh = loc === "zh-CN";
  if (diff < 60) return zh ? "刚刚" : "Just now";
  const mins = Math.floor(diff / 60);
  if (mins < 60) return zh ? `${mins} 分钟前` : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return zh ? `${hours} 小时前` : `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return zh ? `${days} 天前` : `${days}d ago`;
  const d = new Date(unixSecs * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const nowYear = new Date(nowSecs * 1000).getFullYear();
  return y === nowYear ? `${m}-${day}` : `${y}-${m}-${day}`;
}

export function formatAbsoluteDateTime(unixSecs: number | null | undefined): string {
  if (!unixSecs || unixSecs <= 0) return "";
  const d = new Date(unixSecs * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function formatTtlMinutes(ttlSeconds: number, loc: "zh-CN" | "en"): string {
  const mins = Math.max(1, Math.round(ttlSeconds / 60));
  if (mins >= 60 && mins % 60 === 0) {
    const hours = mins / 60;
    return loc === "zh-CN" ? `${hours} 小时` : `${hours}h`;
  }
  return loc === "zh-CN" ? `${mins} 分钟` : `${mins}m`;
}

// ── Markdown Reader Block & Inline Parser ────────────────────────────────────

export type MdBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "math"; formula: string }
  | { type: "image"; alt: string; url: string }
  | { type: "hr" };

export type MdInlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "italic"; value: string }
  | { type: "code"; value: string }
  | { type: "math"; value: string }
  | { type: "link"; label: string; url: string }
  | { type: "image"; alt: string; url: string };

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/;
const STANDALONE_IMAGE_LINK_RE = /^\[(?:\[图片\]|\[Image\])\s*([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/i;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => c.trim());
}

/** Parses sanitized Markdown into renderable reader blocks (zero remote image fetching). */
export function parseMarkdownBlocks(raw: string): MdBlock[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  const blocks: MdBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([\w.+-]*)/);
    if (fenceMatch) {
      const language = fenceMatch[1] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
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
      blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    // Standalone image or core-sanitized image link placeholder
    const imgMatch = trimmed.match(STANDALONE_IMAGE_RE);
    if (imgMatch) {
      blocks.push({ type: "image", alt: imgMatch[1].trim(), url: imgMatch[2].trim() });
      i++;
      continue;
    }
    const imgLinkMatch = trimmed.match(STANDALONE_IMAGE_LINK_RE);
    if (imgLinkMatch) {
      blocks.push({ type: "image", alt: imgLinkMatch[1].replace(/\s*↗$/, "").trim(), url: imgLinkMatch[2].trim() });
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
        next.startsWith("$$") ||
        /^#{1,6}\s+/.test(next) ||
        next.startsWith(">") ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^(?:---+|\*\*\*+|___+)$/.test(next) ||
        STANDALONE_IMAGE_RE.test(next) ||
        STANDALONE_IMAGE_LINK_RE.test(next) ||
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

const INLINE_RE =
  /!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|`([^`]+)`|\$([^$\n]+)\$|\*\*([^*]+)\*\*|\*([^*]+)\*/g;

/** Splits inline Markdown into tokens (links, images, inline code, inline math, bold, italic). */
export function parseInlineTokens(text: string): MdInlineToken[] {
  const tokens: MdInlineToken[] = [];
  let lastIndex = 0;
  INLINE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      tokens.push({ type: "image", alt: match[1] ?? "", url: match[2] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: "link", label: match[3] ?? match[4], url: match[4] });
    } else if (match[5] !== undefined) {
      tokens.push({ type: "code", value: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ type: "math", value: match[6] });
    } else if (match[7] !== undefined) {
      tokens.push({ type: "bold", value: match[7] });
    } else if (match[8] !== undefined) {
      tokens.push({ type: "italic", value: match[8] });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens.length > 0 ? tokens : [{ type: "text", value: text }];
}

// ── Directory Table Layout, Search & Custom Entry Helpers ────────────────────

export interface NavTableColumns {
  showCopy: boolean;
  showMeta: boolean;
  showDescription: boolean;
  showNote: boolean;
  labels: {
    name: string;
    copy: string;
    meta: string;
    description: string;
    note: string;
  };
}

/**
 * Resolves visible columns and localized headers for a `layout = "table"` directory category.
 * Optional columns (`copy`, `meta`, `description`, `note`) are automatically hidden when empty
 * across all rows in the category.
 */
export function resolveNavTableColumns(group: NavCategoryGroup, loc: "zh-CN" | "en"): NavTableColumns {
  const zh = loc === "zh-CN";
  const entries = group.entries;
  const showCopy = entries.some((e) => Boolean(e.copy_value && e.copy_value.trim().length > 0));
  const showMeta = entries.some((e) => resolveLocalized(e.meta, loc).trim().length > 0);
  const showDescription = entries.some((e) => resolveLocalized(e.description, loc).trim().length > 0);
  const showNote = entries.some((e) => resolveLocalized(e.note, loc).trim().length > 0);

  const customLabels = group.column_labels;
  return {
    showCopy,
    showMeta,
    showDescription,
    showNote,
    labels: {
      name: zh ? "名称" : "Name",
      copy: resolveLocalized(customLabels?.copy, loc).trim() || (zh ? "标识" : "Code"),
      meta: resolveLocalized(customLabels?.meta, loc).trim() || (zh ? "归属" : "Affiliation"),
      description: zh ? "描述" : "Description",
      note: resolveLocalized(customLabels?.note, loc).trim() || (zh ? "备注" : "Note"),
    },
  };
}

/** Client-side instant search matcher covering title, description, URL, tags, copy_value, copy_label, meta, note, detail. */
export function matchesNavQuery(entry: NavEntry, rawQuery: string, loc: "zh-CN" | "en"): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const haystacks = [
    entry.title,
    entry.url ?? "",
    entry.copy_value ?? "",
    resolveLocalized(entry.copy_label, loc),
    resolveLocalized(entry.description, loc),
    resolveLocalized(entry.meta, loc),
    resolveLocalized(entry.note, loc),
    resolveLocalized(entry.detail, loc),
    ...entry.tags,
  ];
  return haystacks.some((h) => h.toLowerCase().includes(q));
}

/** True when a directory entry has expandable detail fields beyond its title. */
export function hasNavDetailContent(entry: NavEntry, loc: "zh-CN" | "en"): boolean {
  return (
    resolveLocalized(entry.detail, loc).trim().length > 0 ||
    resolveLocalized(entry.description, loc).trim().length > 0 ||
    resolveLocalized(entry.meta, loc).trim().length > 0 ||
    resolveLocalized(entry.note, loc).trim().length > 0 ||
    entry.tags.length > 0
  );
}

export type CustomNavValidationError = "title_required" | "url_or_copy_required" | "url_invalid";

/** Validates custom directory entry form inputs: requires title and at least one of url or copy_value. */
export function validateCustomNavForm(input: {
  title: string;
  url?: string;
  copy_value?: string;
}): CustomNavValidationError | null {
  if (!input.title.trim()) return "title_required";
  const url = (input.url ?? "").trim();
  const copy = (input.copy_value ?? "").trim();
  if (!url && !copy) return "url_or_copy_required";
  if (url && !isSafeExternalUrl(url)) return "url_invalid";
  return null;
}
