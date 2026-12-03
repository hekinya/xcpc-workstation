// Unit & UI tests for Phase 9C Offline Algorithm Wiki (`WikiView`, `wikiLogic`, `wikiBridge`,
// prefix Command Palette routing, multi-tab, notes, and i18n parity).

import { describe, expect, open, test } from "nsh/test";
import { en, zhCN } from "./i18n";
import type { WikiNavNode, WikiPack } from "./info/types";
import {
  assetPayloadToDataUri,
  buildWikiBreadcrumbs,
  closeWikiTab,
  countInPageMatches,
  createEmptyWikiTab,
  extractWikiRefsFromText,
  MathPreviewLruCache,
  openDocInTabs,
  parseAssetUri,
  parseWikiInlineTokens,
  parseWikiMarkdownBlocks,
  parseWikiPalettePrefix,
  parseWikiUri,
  resolvePackIdByHint,
} from "./info/wikiLogic";
import { goInfoWiki, info, infoSubTab, wikiFocusTarget } from "./store";

const SAMPLE_PACK: WikiPack = {
  pack_id: "oi-wiki",
  name: "OI-wiki",
  kind: "local_dir",
  layout_flavor: "mkdocs",
  root_path: "/tmp/oi-wiki",
  docs_dir: "docs",
  license: "CC BY-SA 4.0",
  upstream_repo: "https://github.com/OI-wiki/OI-wiki",
  doc_count: 2,
  created_at: 1700000000,
};

const SAMPLE_NAV: WikiNavNode[] = [
  {
    title: "数据结构",
    children: [
      { title: "线段树", rel_path: "ds/seg.md", doc_uid: "doc-seg" },
      { title: "树状数组", rel_path: "ds/bit.md", doc_uid: "doc-bit" },
    ],
  },
];

const SAMPLE_BODY_MD = [
  "## 简介",
  "",
  "线段树支持区间查询与修改，参见 [树状数组](xcpc-wiki://oi-wiki/ds/bit.md#intro)。",
  "",
  '<!-- xcpc-admonition kind="note" state="open" title="复杂度提示" -->',
  "<details open>",
  "<summary>复杂度提示</summary>",
  "",
  "单次操作时间复杂度为 $O(\\log n)$。",
  "</details>",
  "<!-- /xcpc-admonition -->",
  "",
  "<!-- xcpc-tabs -->",
  '<!-- xcpc-tab label="C++" -->',
  "```cpp",
  "void build(int p, int l, int r) {}",
  "```",
  "<!-- /xcpc-tab -->",
  '<!-- xcpc-tab label="Python" -->',
  "```python",
  "def build(p, l, r): pass",
  "```",
  "<!-- /xcpc-tab -->",
  "<!-- /xcpc-tabs -->",
  "",
  "[离线占位图: 外部示意图]",
].join("\n");

describe("Phase 9C Wiki URI, Prefix Routing & Pure Logic", () => {
  test("parses xcpc-wiki:// and xcpc-asset:// URIs accurately", () => {
    expect(parseWikiUri("xcpc-wiki://oi-wiki/ds/seg.md#区间修改")).toEqual({
      packId: "oi-wiki",
      relPath: "ds/seg.md",
      anchor: "区间修改",
    });
    expect(parseWikiUri("https://example.com")).toBeNull();

    expect(parseAssetUri("xcpc-asset://oi-wiki/ds/images/seg.svg")).toEqual({
      packId: "oi-wiki",
      relPath: "ds/images/seg.svg",
    });
    expect(parseAssetUri("xcpc-wiki://oi-wiki/ds/seg.md")).toBeNull();
  });

  test("extracts xcpc-wiki:// references from snippet notes", () => {
    const refs = extractWikiRefsFromText(
      "参考 [线段树](xcpc-wiki://oi-wiki/ds/seg.md#build) 与 xcpc-wiki://oi-wiki/ds/bit.md",
    );
    expect(refs.length).toBe(2);
    expect(refs[0]).toEqual({ packId: "oi-wiki", relPath: "ds/seg.md", anchor: "build" });
    expect(refs[1]).toEqual({ packId: "oi-wiki", relPath: "ds/bit.md", anchor: undefined });
  });

  test("parses Zeal/Dash-style command palette prefixes and resolves pack hints", () => {
    expect(parseWikiPalettePrefix("oi:线段树")).toEqual({ mode: "pack", packHint: "oi", query: "线段树" });
    expect(parseWikiPalettePrefix("cp:dinic")).toEqual({ mode: "pack", packHint: "cp", query: "dinic" });
    expect(parseWikiPalettePrefix("note:模逆元")).toEqual({ mode: "note", query: "模逆元" });
    expect(parseWikiPalettePrefix("skill:graph.flow")).toEqual({ mode: "skill", query: "graph.flow" });
    expect(parseWikiPalettePrefix("segment tree")).toBeNull();

    const cpPack: WikiPack = { ...SAMPLE_PACK, pack_id: "cp-algorithms", name: "CP-Algorithms" };
    expect(resolvePackIdByHint([SAMPLE_PACK, cpPack], "oi")).toBe("oi-wiki");
    expect(resolvePackIdByHint([SAMPLE_PACK, cpPack], "cp")).toBe("cp-algorithms");
  });

  test("parses admonitions, tabbed blocks, internal wiki links, local assets, and blocked images", () => {
    const blocks = parseWikiMarkdownBlocks(SAMPLE_BODY_MD);
    expect(blocks.some((b) => b.type === "heading" && b.text === "简介")).toBe(true);
    const adm = blocks.find((b) => b.type === "admonition");
    expect(adm?.type).toBe("admonition");
    if (adm?.type === "admonition") {
      expect(adm.kind).toBe("note");
      expect(adm.state).toBe("open");
      expect(adm.title).toBe("复杂度提示");
      expect(adm.blocks.length).toBeGreaterThan(0);
    }
    const tabs = blocks.find((b) => b.type === "tabs");
    expect(tabs?.type).toBe("tabs");
    if (tabs?.type === "tabs") {
      expect(tabs.items.map((it) => it.label)).toEqual(["C++", "Python"]);
    }
    const blocked = blocks.find((b) => b.type === "blocked_image");
    expect(blocked?.type).toBe("blocked_image");

    const inlineTokens = parseWikiInlineTokens("参见 [树状数组](xcpc-wiki://oi-wiki/ds/bit.md#intro) 与 $O(\\log n)$");
    expect(inlineTokens.some((tok) => tok.type === "wiki_link" && tok.relPath === "ds/bit.md")).toBe(true);
    expect(inlineTokens.some((tok) => tok.type === "math" && tok.value === "O(\\log n)")).toBe(true);
  });

  test("manages multi-tab lifecycle, breadcrumbs, in-page match count, LRU cache, and asset data URIs", () => {
    const t0 = createEmptyWikiTab("新标签页", "oi-wiki");
    const r1 = openDocInTabs([t0], t0.id, { docUid: "doc-seg", packId: "oi-wiki", title: "线段树" });
    expect(r1.tabs.length).toBe(1);
    expect(r1.tabs[0].docUid).toBe("doc-seg");

    const r2 = openDocInTabs(
      r1.tabs,
      r1.activeTabId,
      { docUid: "doc-bit", packId: "oi-wiki", title: "树状数组" },
      { newTab: true },
    );
    expect(r2.tabs.length).toBe(2);
    expect(r2.activeTabId).toBe(r2.tabs[1].id);

    const r3 = closeWikiTab(r2.tabs, r2.activeTabId, r2.tabs[1].id);
    expect(r3.tabs.length).toBe(1);
    expect(r3.activeTabId).toBe(r1.tabs[0].id);

    const crumbs = buildWikiBreadcrumbs(SAMPLE_NAV, "doc-seg", "ds/seg.md");
    expect(crumbs.map((c) => c.title)).toEqual(["数据结构", "线段树"]);

    expect(countInPageMatches("Segment Tree and segment tree", "segment")).toBe(2);

    const cache = new MathPreviewLruCache(8);
    const k = cache.makeKey("a+b", false, false, 1.5);
    cache.set(k, { key: "img-1", width: 40, height: 18 });
    expect(cache.get(k)?.key).toBe("img-1");

    expect(
      assetPayloadToDataUri({
        pack_id: "oi-wiki",
        rel_path: "a.png",
        mime_type: "image/png",
        bytes: [72, 105],
      }),
    ).toBe("data:image/png;base64,SGk=");
  });

  test("maintains strict zh-CN / en i18n parity for Phase 9C wiki keys without forbidden separators", () => {
    const wikiKeys = (Object.keys(zhCN) as (keyof typeof zhCN)[]).filter(
      (k) =>
        k.startsWith("info.wiki.") ||
        k === "info.tab.wiki" ||
        k === "palette.action.infoWiki" ||
        k.startsWith("palette.group.wiki") ||
        k === "training.progression.wikiTitle" ||
        k === "snippets.action.openWiki",
    );
    expect(wikiKeys.length).toBeGreaterThan(30);
    for (const key of wikiKeys) {
      expect(typeof en[key]).toBe("string");
      expect(en[key].length).toBeGreaterThan(0);
      expect(zhCN[key]).not.toContain("·");
      expect(en[key]).not.toContain("·");
      expect(zhCN[key]).not.toContain("|");
      expect(en[key]).not.toContain("|");
    }
  });

  test("goInfoWiki updates infoSubTab and wikiFocusTarget", () => {
    const prevInfo = info();
    const prevTab = infoSubTab();
    try {
      info.set({ ...prevInfo, infoEnabled: true });
      goInfoWiki({ docUid: "doc-seg", anchor: "intro" });
      expect(infoSubTab()).toBe("wiki");
      expect(wikiFocusTarget()?.docUid).toBe("doc-seg");
      expect(wikiFocusTarget()?.anchor).toBe("intro");
    } finally {
      info.set(prevInfo);
      infoSubTab.set(prevTab);
    }
  });
});

describe("Phase 9C WikiView Headless UI", () => {
  test("renders empty state, then TOC navigation, multi-tab, admonitions, tabbed blocks, and TASL footer", async () => {
    const app = await open("./infoWikiTestHarness.tsx", {
      width: 1120,
      height: 700,
      platform: "linux",
    });

    // 1. Empty state when 0 packs mounted
    await app.waitFor("id:wiki-empty-mount-local");
    expect(app.accessibility("id:wiki-empty-mount-local")).not.toBeNull();
    expect(app.accessibility("id:wiki-empty-import-kpack")).not.toBeNull();
    expect(app.accessibility("id:wiki-empty-browse-plugins")).not.toBeNull();

    // 2. Toggle to mounted pack state
    await app.press("id:harness-toggle-mounted");
    await app.waitFor("id:wiki-toc-sidebar");
    expect(app.accessibility("id:wiki-tab-bar")).not.toBeNull();
    expect(app.accessibility("id:wiki-inspector")).not.toBeNull();

    // 3. Click TOC node to open document
    await app.waitFor("id:wiki-toc-node-doc-seg");
    await app.press("id:wiki-toc-node-doc-seg");
    await app.waitFor("id:wiki-doc-title");
    expect(app.accessibility("id:wiki-tasl-footer")).not.toBeNull();
    expect(app.accessibility("id:wiki-doc-skill-badges")).not.toBeNull();
    expect(app.accessibility("id:wiki-admonition-note")).not.toBeNull();
    expect(app.accessibility("id:wiki-tabbed-block")).not.toBeNull();
    expect(app.accessibility("id:wiki-blocked-image")).not.toBeNull();

    // 4. Open a second tab and navigate to 树状数组
    await app.press("id:wiki-new-tab-btn");
    await app.waitFor("id:wiki-toc-node-doc-bit");
    await app.press("id:wiki-toc-node-doc-bit");
    await app.waitFor("id:wiki-doc-title");
    expect(app.texts()).toContain("树状数组");
  });
});
