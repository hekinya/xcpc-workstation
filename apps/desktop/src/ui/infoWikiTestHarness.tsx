// Headless test harness for Phase 9C Offline Algorithm Wiki (`WikiView`):
// Supports switching between empty state (0 packs) and mounted pack state with TOC, multi-tab,
// admonitions, tabbed code blocks, blocked remote images, TASL footer, and notes.

import { mount, signal, View } from "nsh";
import { languagePref } from "./i18n";
import type { WikiDoc, WikiNavNode, WikiNote, WikiPack } from "./info/types";
import { setWikiBridgeOverride } from "./info/wikiBridge";
import { WikiView } from "./info/WikiView";
import { Btn } from "./kit";
import { bumpInfoRevision } from "./store";
import { SPACE } from "./tokens";

languagePref.set("zh-CN");

const SAMPLE_PACK: WikiPack = {
  pack_id: "oi-wiki",
  name: "OI-wiki",
  kind: "local_dir",
  layout_flavor: "mkdocs",
  root_path: "/tmp/oi-wiki",
  docs_dir: "docs",
  license: "CC BY-SA 4.0",
  upstream_repo: "https://github.com/OI-wiki/OI-wiki",
  attribution: {
    title: "OI-wiki",
    author: "OI-wiki Contributors",
    source: "https://github.com/OI-wiki/OI-wiki",
    license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
    sata_notice: "本项目遵循 SATA 协议，欢迎 Star 致谢全体作者。",
  },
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

const SAMPLE_DOC_SEG: WikiDoc = {
  doc_uid: "doc-seg",
  pack_id: "oi-wiki",
  rel_path: "ds/seg.md",
  title: "线段树",
  tags: ["ds", "tree"],
  body_md: [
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
  ].join("\n"),
  skill_links: [
    {
      skill_node_id: "ds.seg_tree",
      pack_id: "oi-wiki",
      target_doc_uid: "doc-seg",
      link_kind: "primary",
      origin: "builtin",
    },
  ],
  notes: [],
};

const SAMPLE_DOC_BIT: WikiDoc = {
  doc_uid: "doc-bit",
  pack_id: "oi-wiki",
  rel_path: "ds/bit.md",
  title: "树状数组",
  body_md: "## 简介\n\n树状数组支持单点修改与前缀和查询。",
  skill_links: [],
  notes: [],
};

const mountedMode = signal(false);
const notesStore: WikiNote[] = [];

setWikiBridgeOverride({
  infoWikiListPacks: () => ({ ok: true, reportJson: JSON.stringify(mountedMode() ? [SAMPLE_PACK] : []) }),
  infoWikiGetNav: () => ({ ok: true, reportJson: JSON.stringify(SAMPLE_NAV) }),
  infoWikiGetDoc: (docUid) => ({
    ok: true,
    reportJson: JSON.stringify(docUid === "doc-bit" ? SAMPLE_DOC_BIT : SAMPLE_DOC_SEG),
  }),
  infoWikiResolvePath: (_packId, relPath) => ({
    ok: true,
    reportJson: JSON.stringify({ doc_uid: relPath.includes("bit") ? "doc-bit" : "doc-seg" }),
  }),
  infoWikiGetSkillLinksForDoc: (docUid) => ({
    ok: true,
    reportJson: JSON.stringify(docUid === "doc-seg" ? SAMPLE_DOC_SEG.skill_links : []),
  }),
  infoWikiGetNotes: (docUid) => ({
    ok: true,
    reportJson: JSON.stringify(notesStore.filter((n) => !docUid || n.doc_uid === docUid)),
  }),
  infoWikiUpsertNote: (docUid, anchorId, bodyMd) => {
    const note: WikiNote = {
      note_id: `note-${docUid}`,
      doc_uid: docUid,
      anchor_id: anchorId ?? null,
      body_md: bodyMd ?? "",
      updated_at: 1700000100,
    };
    notesStore.splice(0, notesStore.length, note);
    return { ok: true, reportJson: JSON.stringify(note) };
  },
  infoWikiSaveSnippetDraft: () => ({
    ok: true,
    reportJson: JSON.stringify({ rel_path: "snippets/drafts/seg.hpp" }),
  }),
});

function Harness() {
  return (
    <View style={{ flex: 1, flexDirection: "column" }} class="bg-card">
      <View style={{ flexDirection: "row", padding: SPACE[4] }}>
        <Btn
          testID="harness-toggle-mounted"
          size="sm"
          variant="outline"
          label="Toggle Mounted"
          onPress={() => {
            mountedMode.set(!mountedMode());
            bumpInfoRevision();
          }}
        />
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>
        <WikiView active />
      </View>
    </View>
  );
}

mount(Harness);
