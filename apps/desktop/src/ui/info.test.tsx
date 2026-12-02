// Unit & logic tests for Phase 9A Info Hub (`apps/desktop/src/ui/info/**` & 7-slot NavRail).

import { describe, expect, test } from "nsh/test";
import { en, languagePref, zhCN } from "./i18n";
import {
  extractUrlHost,
  formatAbsoluteDateTime,
  formatRelativeTime,
  formatTtlMinutes,
  hasEnabledFeedSources,
  hasRefreshableNavSources,
  isFeedSourceKind,
  isNativeSource,
  isNavSourceKind,
  isPluginSourceKind,
  isSafeExternalUrl,
  parseInfoReport,
  parseInlineTokens,
  parseMarkdownBlocks,
} from "./info/infoLogic";
import type { InfoSource } from "./info/types";
import { shortcutForSpace, spaceName, visibleSpaces } from "./logic";

function makeSource(partial: Partial<InfoSource> & Pick<InfoSource, "id" | "kind" | "name">): InfoSource {
  return {
    enabled: true,
    ttl_seconds: 1800,
    consecutive_failures: 0,
    created_at: 1700000000,
    ...partial,
  };
}

describe("Phase 9A 7-slot NavRail & Info space", () => {
  test("places info between training (mod+4) and tools (mod+6) when enabled", () => {
    const opts = { hasWorkspace: true, snippetsEnabled: true, trainingEnabled: true, infoEnabled: true };
    expect(visibleSpaces(opts)).toEqual([
      "problems",
      "contests",
      "snippets",
      "training",
      "info",
      "tools",
      "settings",
    ]);
    expect(shortcutForSpace("training", opts)).toBe("mod+4");
    expect(shortcutForSpace("info", opts)).toBe("mod+5");
    expect(shortcutForSpace("tools", opts)).toBe("mod+6");
    expect(shortcutForSpace("settings", opts)).toBe("mod+7");
  });

  test("hides info slot and shifts tools/settings shortcuts when infoEnabled is false", () => {
    const opts = { hasWorkspace: true, snippetsEnabled: true, trainingEnabled: true, infoEnabled: false };
    expect(visibleSpaces(opts)).toEqual(["problems", "contests", "snippets", "training", "tools", "settings"]);
    expect(shortcutForSpace("info", opts)).toBeUndefined();
    expect(shortcutForSpace("tools", opts)).toBe("mod+5");
    expect(shortcutForSpace("settings", opts)).toBe("mod+6");
  });

  test("returns bilingual space names for info", () => {
    const prev = languagePref();
    try {
      languagePref.set("zh-CN");
      expect(spaceName("info")).toBe("信息");
      languagePref.set("en");
      expect(spaceName("info")).toBe("Info");
    } finally {
      languagePref.set(prev);
    }
  });
});

describe("Phase 9A Info Hub source classification & helpers", () => {
  test("classifies feed, nav, native, and plugin source kinds accurately", () => {
    expect(isFeedSourceKind("feed_url")).toBe(true);
    expect(isFeedSourceKind("declarative_feed")).toBe(true);
    expect(isFeedSourceKind("plugin_feed")).toBe(true);
    expect(isFeedSourceKind("nav_url")).toBe(false);
    expect(isFeedSourceKind("plugin_nav")).toBe(false);

    expect(isNavSourceKind("nav_url")).toBe(true);
    expect(isNavSourceKind("plugin_nav")).toBe(true);
    expect(isNavSourceKind("feed_url")).toBe(false);

    expect(isPluginSourceKind("plugin_feed")).toBe(true);
    expect(isPluginSourceKind("plugin_nav")).toBe(true);
    expect(isPluginSourceKind("feed_url")).toBe(false);

    const nativeFeed = makeSource({ id: "feed:1", kind: "feed_url", name: "Blog" });
    const disabledFeed = makeSource({ id: "feed:2", kind: "feed_url", name: "Muted", enabled: false });
    const pluginNav = makeSource({ id: "plugin:p/nav", kind: "plugin_nav", name: "Starter", plugin_id: "p" });

    expect(isNativeSource(nativeFeed)).toBe(true);
    expect(isNativeSource(pluginNav)).toBe(false);

    expect(hasEnabledFeedSources([disabledFeed, pluginNav])).toBe(false);
    expect(hasEnabledFeedSources([disabledFeed, nativeFeed])).toBe(true);
    expect(hasRefreshableNavSources([nativeFeed])).toBe(false);
    expect(hasRefreshableNavSources([pluginNav])).toBe(true);
  });

  test("validates external URLs strictly to http/https", () => {
    expect(isSafeExternalUrl("https://codeforces.com/blog/entry/1")).toBe(true);
    expect(isSafeExternalUrl("http://127.0.0.1:8080/feed.xml")).toBe(true);
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeExternalUrl("data:text/html,hi")).toBe(false);
    expect(isSafeExternalUrl("")).toBe(false);
    expect(extractUrlHost("https://qoj.ac/announcements?page=1")).toBe("qoj.ac");
  });

  test("parses JSON reports safely with fallback", () => {
    expect(parseInfoReport({ ok: true, reportJson: '{"a":1}' }, { a: 0 })).toEqual({ a: 1 });
    expect(parseInfoReport({ ok: false, reportJson: '{"a":1}' }, { a: 0 })).toEqual({ a: 0 });
    expect(parseInfoReport({ ok: true, reportJson: "{broken" }, { a: 0 })).toEqual({ a: 0 });
    expect(parseInfoReport(undefined, [1, 2])).toEqual([1, 2]);
  });

  test("formats relative timestamps and TTL in zh-CN and en", () => {
    const now = 1_750_000_000;
    expect(formatRelativeTime(now - 20, "zh-CN", now)).toBe("刚刚");
    expect(formatRelativeTime(now - 20, "en", now)).toBe("Just now");
    expect(formatRelativeTime(now - 180, "zh-CN", now)).toBe("3 分钟前");
    expect(formatRelativeTime(now - 180, "en", now)).toBe("3m ago");
    expect(formatRelativeTime(now - 7200, "zh-CN", now)).toBe("2 小时前");
    expect(formatRelativeTime(now - 7200, "en", now)).toBe("2h ago");
    expect(formatRelativeTime(now - 172800, "zh-CN", now)).toBe("2 天前");
    expect(formatRelativeTime(now - 172800, "en", now)).toBe("2d ago");
    expect(formatAbsoluteDateTime(now)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(formatTtlMinutes(1800, "zh-CN")).toBe("30 分钟");
    expect(formatTtlMinutes(3600, "en")).toBe("1h");
  });
});

describe("Phase 9A Markdown reader parser (zero remote image fetch)", () => {
  test("parses headings, code, math, lists, blockquotes, tables, hr, and image placeholders", () => {
    const md = [
      "# ICPC 2026 Announcement",
      "",
      "Check **important** details in `main.cpp` with $O(n \\log n)$ and [site](https://icpc.global).",
      "",
      "```cpp",
      "int main() { return 0; }",
      "```",
      "",
      "$$",
      "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}",
      "$$",
      "",
      "![Schedule](https://icpc.global/img/schedule.png)",
      "",
      "[[图片] Bracket ↗](https://icpc.global/img/bracket.png)",
      "",
      "| Team | Solved |",
      "| --- | --- |",
      "| Alpha | 10 |",
      "",
      "> Fair play matters.",
      "",
      "- Rule A",
      "- Rule B",
      "",
      "1. Register",
      "2. Compete",
      "",
      "---",
    ].join("\n");

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "code",
      "math",
      "image",
      "image",
      "table",
      "blockquote",
      "list",
      "list",
      "hr",
    ]);

    expect(blocks[0]).toEqual({ type: "heading", level: 1, text: "ICPC 2026 Announcement" });
    expect(blocks[2]).toEqual({ type: "code", language: "cpp", code: "int main() { return 0; }" });
    expect(blocks[3]).toEqual({ type: "math", formula: "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}" });
    expect(blocks[4]).toEqual({ type: "image", alt: "Schedule", url: "https://icpc.global/img/schedule.png" });
    expect(blocks[5]).toEqual({ type: "image", alt: "Bracket", url: "https://icpc.global/img/bracket.png" });
    expect(blocks[6]).toEqual({ type: "table", headers: ["Team", "Solved"], rows: [["Alpha", "10"]] });
    expect(blocks[7]).toEqual({ type: "blockquote", lines: ["Fair play matters."] });
    expect(blocks[8]).toEqual({ type: "list", ordered: false, items: ["Rule A", "Rule B"] });
    expect(blocks[9]).toEqual({ type: "list", ordered: true, items: ["Register", "Compete"] });
  });

  test("tokenizes inline markdown safely including inline images as placeholders", () => {
    const tokens = parseInlineTokens("See **bold**, *italic*, `code`, $x^2$, [link](https://qoj.ac), ![pic](https://qoj.ac/a.png)");
    expect(tokens.some((t) => t.type === "bold" && t.value === "bold")).toBe(true);
    expect(tokens.some((t) => t.type === "italic" && t.value === "italic")).toBe(true);
    expect(tokens.some((t) => t.type === "code" && t.value === "code")).toBe(true);
    expect(tokens.some((t) => t.type === "math" && t.value === "x^2")).toBe(true);
    expect(tokens.some((t) => t.type === "link" && t.url === "https://qoj.ac")).toBe(true);
    expect(tokens.some((t) => t.type === "image" && t.alt === "pic" && t.url === "https://qoj.ac/a.png")).toBe(true);
  });
});

describe("Phase 9A Info Hub i18n coverage", () => {
  test("all info.* and space.info keys exist in both zh-CN and en dictionaries", () => {
    const infoKeys = Object.keys(zhCN).filter(
      (k) => k.startsWith("info.") || k === "space.info" || k === "shortcuts.item.spaceInfo" || k.startsWith("palette.action.info"),
    );
    expect(infoKeys.length).toBeGreaterThan(50);
    for (const k of infoKeys) {
      expect(zhCN[k as keyof typeof zhCN]).toBeTruthy();
      expect(en[k as keyof typeof en]).toBeTruthy();
    }
  });
});
