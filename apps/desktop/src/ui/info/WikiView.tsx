// The offline wiki (docs/specs/info/wiki.md, 9c-polish.md): a collapsible navigation sidebar
// (pack switcher, search across packs, the navigation tree following the page shown) and the
// reader (`WikiReader`: `TextView` sections, the reader's note, attribution, previous / next),
// with tabs (Cmd+T / Cmd+W) and in-page find (Cmd+F).

import {
  cleanup,
  computed,
  effect,
  keymap,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  type ScrollRef,
  type ViewRef,
} from "nsh";
import { Input } from "nsh/base";
import { t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, DelayedSpinner, FOCUS_RING, IconBtn, tip, TruncText } from "../kit";
import { EmptyState, FilterEmpty } from "../layout";
import { AppMenu, type MenuEntry } from "../Menu";
import { Modal } from "../Modal";
import { parseJsonPayload } from "../snippets/snippetLogic";
import type { SnippetListPayload, SnippetSummaryItem } from "../snippets/types";
import {
  bumpInfoRevision,
  bumpSnippetsRevision,
  info,
  infoRevision,
  jumpToSnippet,
  openToolsCatalog,
  preview,
  snippetsRevision,
  wikiFocusTarget,
} from "../store";
import { showToast } from "../Toast";
import { colorTransition, CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, ROW, SPACE, TYPE } from "../tokens";
import { fetchTrainingProgression } from "../training/progressionBridge";
import type { SkillNodeState } from "../training/progressionLogic";
import type { SkillWikiLink, WikiDoc, WikiNavNode, WikiPack, WikiSearchHit } from "./types";
import { WikiReader, type WikiLinkedSnippet } from "./WikiReader";
import {
  wikiGetDoc,
  wikiGetNav,
  wikiGetSkillLinksForDoc,
  wikiImportKpackDialog,
  wikiListPacks,
  wikiMountLocalDialog,
  wikiRemovePack,
  wikiResolvePath,
  wikiSaveSnippetDraft,
  wikiSearch,
  wikiSyncPack,
} from "./wikiBridge";
import {
  buildWikiBreadcrumbs,
  closeWikiTab,
  createEmptyWikiTab,
  flattenWikiNav,
  openDocInTabs,
  wikiAncestorKeys,
  wikiNavKey,
  wikiNeighbours,
  type WikiBreadcrumb,
  type WikiNavPage,
  type WikiTab,
} from "./wikiLogic";

const SIDEBAR_WIDTH = 268;

// ── Recursive TOC Tree Node ──────────────────────────────────────────────────

function WikiNavTreeNode(props: {
  node: WikiNavNode;
  depth: number;
  index: number;
  activeDocUid: string | null;
  onSelectedRow: (row: ViewRef) => void;
  expandedKeys: () => ReadonlySet<string>;
  onToggleExpand: (key: string) => void;
  onSelectDoc: (node: WikiNavNode) => void;
}) {
  const hasChildren = () => Boolean(props.node.children && props.node.children.length > 0);
  const nodeKey = () => wikiNavKey(props.node, props.depth, props.index);
  const expanded = () => props.expandedKeys().has(nodeKey());
  const isSelected = () => Boolean(props.node.doc_uid && props.node.doc_uid === props.activeDocUid);
  let rowRef: ViewRef | null = null;
  effect(() => {
    if (isSelected() && rowRef) props.onSelectedRow(rowRef);
  });

  function handlePress() {
    if (props.node.doc_uid || props.node.rel_path) {
      props.onSelectDoc(props.node);
    } else if (hasChildren()) {
      props.onToggleExpand(nodeKey());
    }
  }

  return (
    <View>
      <View
        ref={(r) => {
          rowRef = r;
          if (isSelected()) props.onSelectedRow(r);
        }}
        class={isSelected() ? `bg-accent ${FOCUS_RING}` : `hover:bg-muted/70 ${FOCUS_RING}`}
        style={{
          height: CONTROL.md,
          paddingLeft: SPACE[8] + props.depth * 14,
          paddingRight: SPACE[8],
          borderRadius: RADIUS.sm,
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[4],
          ...colorTransition(),
        }}
      >
        <If
          when={hasChildren()}
          else={<View style={{ width: 14, flexShrink: 0 }} />}
        >
          <View
            onPress={() => props.onToggleExpand(nodeKey())}
            style={{ width: 14, height: 14, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
          >
            <Icon name={expanded() ? "chevronDown" : "chevronRight"} size="sm" tone="muted-foreground" />
          </View>
        </If>
        <View
          testID={`wiki-toc-node-${nodeKey()}`}
          onPress={handlePress}
          style={{ flex: 1, minWidth: 0, justifyContent: "center", height: "100%" }}
        >
          <TruncText
            style={{
              fontSize: FONT_SIZE.caption,
              lineHeight: LINE_HEIGHT.caption,
              fontWeight: isSelected() ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
            class={isSelected() ? "text-foreground" : "text-secondary-foreground"}
          >
            {props.node.title}
          </TruncText>
        </View>
      </View>
      <If when={hasChildren() && expanded()}>
        <View>
          <Each of={props.node.children!} key={(ch, i) => wikiNavKey(ch, props.depth + 1, i)}>
            {(ch, i) => (
              <WikiNavTreeNode
                node={ch()}
                depth={props.depth + 1}
                index={i()}
                activeDocUid={props.activeDocUid}
                onSelectedRow={props.onSelectedRow}
                expandedKeys={props.expandedKeys}
                onToggleExpand={props.onToggleExpand}
                onSelectDoc={props.onSelectDoc}
              />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ── Main WikiView Component ──────────────────────────────────────────────────

export function WikiView(props: { active: boolean; onBrowsePacks?: () => void }) {
  const packs = signal<WikiPack[]>([]);
  const activePackId = signal<string | null>(null);
  const navTree = signal<WikiNavNode[]>([]);
  const expandedKeys = signal<ReadonlySet<string>>(new Set());

  const sidebarOpen = signal(true);
  const syncing = signal(false);

  // Search state (left sidebar)
  const searchQuery = signal("");
  const searchHits = signal<WikiSearchHit[]>([]);

  // Tabs and the page shown
  const tabs = signal<WikiTab[]>([]);
  const activeTabId = signal<string | null>(null);
  const currentDoc = signal<WikiDoc | null>(null);
  const docSkillLinks = signal<SkillWikiLink[]>([]);
  /** Bumped to ask the reader to scroll to the note / open in-page find. */
  const noteRequest = signal(0);
  const findRequest = signal(0);
  let flushReaderNote: (() => void) | null = null;
  /** Where each tab's page was left (scroll offset by tab and page). */
  const tabScrollY = new Map<string, number>();

  // Workspace skill proficiency & snippets for bidirectional linkage
  const skillNodeMap = signal<Map<string, SkillNodeState>>(new Map());
  const workspaceSnippets = signal<SnippetSummaryItem[]>([]);

  // Remove pack confirmation modal
  const removeTarget = signal<WikiPack | null>(null);

  // The navigation tree's scroll view, to bring the page shown into view.
  let treeScrollRef: ScrollRef | null = null;
  let treeScrollBox: ViewRef | null = null;

  const activePack = computed(() => packs().find((p) => p.pack_id === activePackId()) ?? packs()[0]);
  const docPack = computed(() => packs().find((p) => p.pack_id === currentDoc()?.pack_id) ?? activePack());
  const activeTab = computed(() => tabs().find((tb) => tb.id === activeTabId()) ?? null);
  const activeAnchor = computed(() => activeTab()?.anchor ?? null);

  /** Ancestors of the page in the navigation tree (the page itself is the title). */
  const ancestors = computed<WikiBreadcrumb[]>(() => {
    const doc = currentDoc();
    if (!doc) return [];
    return buildWikiBreadcrumbs(navTree(), doc.doc_uid, doc.rel_path).slice(0, -1);
  });

  const navPages = computed(() => flattenWikiNav(navTree()));
  const neighbours = computed(() => {
    const doc = currentDoc();
    return doc ? wikiNeighbours(navPages(), doc.doc_uid, doc.rel_path) : { prev: null, next: null };
  });

  const linkedWorkspaceSnippets = computed<WikiLinkedSnippet[]>(() => {
    const doc = currentDoc();
    if (!doc) return [];
    const allSnips = workspaceSnippets();
    if (allSnips.length === 0) return [];
    const linkedSkillIds = new Set(docSkillLinks().map((l) => l.skill_node_id.toLowerCase()));
    const titleLower = doc.title.toLowerCase();
    return allSnips
      .filter((s) => {
        const slugLower = s.slug.toLowerCase();
        const tagsLower = (s.tags ?? []).map((tg) => tg.toLowerCase());
        if (tagsLower.some((tg) => linkedSkillIds.has(tg))) return true;
        if (titleLower.length >= 2 && s.title.toLowerCase().includes(titleLower)) return true;
        for (const sid of linkedSkillIds) {
          const shortKey = sid.includes(".") ? sid.split(".").pop()! : sid;
          if (shortKey.length >= 3 && (slugLower.includes(shortKey) || tagsLower.includes(shortKey))) {
            return true;
          }
        }
        return false;
      })
      .slice(0, 6)
      .map((s) => ({ slug: s.slug, title: s.title }));
  });

  /** Brings the selected tree row into view, only when it is outside the visible part. */
  function revealTreeRow(row: ViewRef) {
    setTimeout(() => {
      const box = treeScrollBox;
      if (!box) return;
      void Promise.all([row.measure(), box.measure()]).then(([r, b]) => {
        if (!r || !b) return;
        const top = r.pagePosition.y;
        const bottom = top + r.bounds.size.height;
        const viewTop = b.pagePosition.y;
        const viewBottom = viewTop + b.bounds.size.height;
        if (top < viewTop || bottom > viewBottom) row.reveal({ vertical: "center", animated: false });
      });
    }, 0);
  }

  /** Expands the ancestors of the page shown (the user's other collapses stay). */
  function expandToDoc(doc: WikiDoc) {
    const keys = wikiAncestorKeys(navTree(), doc.doc_uid, doc.rel_path);
    if (keys.length === 0) return;
    const cur = untracked(expandedKeys);
    if (keys.every((k) => cur.has(k))) return;
    const next = new Set(cur);
    for (const k of keys) next.add(k);
    expandedKeys.set(next);
  }

  function loadPacks() {
    const list = wikiListPacks();
    packs.set(list);
    if (list.length === 0) {
      activePackId.set(null);
      navTree.set([]);
      return;
    }
    const cur = untracked(activePackId);
    const targetId = cur && list.some((p) => p.pack_id === cur) ? cur : list[0].pack_id;
    activePackId.set(targetId);
    loadNavForPack(targetId);
  }

  function loadNavForPack(packId: string) {
    const tree = wikiGetNav(packId);
    navTree.set(tree);
    // Expand first level by default so the user sees articles immediately
    const initialExpanded = new Set(untracked(expandedKeys));
    tree.slice(0, 3).forEach((node, i) => initialExpanded.add(wikiNavKey(node, 0, i)));
    expandedKeys.set(initialExpanded);
  }

  function loadWorkspaceContext() {
    if (!info().root) return;
    if (info().snippetsEnabled) {
      const parsed = parseJsonPayload<SnippetListPayload>(preview.listSnippetsJson());
      workspaceSnippets.set(parsed?.snippets ?? []);
    }
    if (info().trainingEnabled) {
      void fetchTrainingProgression().then((res) => {
        if (!res) return;
        const m = new Map<string, SkillNodeState>();
        for (const n of res.nodes) m.set(n.id, n);
        skillNodeMap.set(m);
      });
    }
  }

  function loadDocument(docUid: string, opts?: { anchor?: string | null; newTab?: boolean; packId?: string }) {
    flushReaderNote?.();
    const doc = wikiGetDoc(docUid);
    if (!doc) return;

    if (doc.pack_id && doc.pack_id !== activePackId()) {
      activePackId.set(doc.pack_id);
      loadNavForPack(doc.pack_id);
    }

    const tabRes = openDocInTabs(
      tabs(),
      activeTabId(),
      {
        docUid: doc.doc_uid,
        packId: doc.pack_id,
        title: doc.title,
        anchor: opts?.anchor ?? null,
      },
      { newTab: opts?.newTab },
    );
    tabs.set(tabRes.tabs);
    activeTabId.set(tabRes.activeTabId);
    currentDoc.set(doc);
    expandToDoc(doc);

    const links = doc.skill_links && doc.skill_links.length > 0 ? doc.skill_links : wikiGetSkillLinksForDoc(doc.doc_uid);
    docSkillLinks.set(links);
  }

  function openPage(page: WikiNavPage) {
    if (page.docUid) loadDocument(page.docUid);
    else if (page.relPath && activePackId()) openByPath(activePackId()!, page.relPath);
  }

  function openAncestor(crumb: WikiBreadcrumb) {
    openPage({ title: crumb.title, docUid: crumb.docUid ?? null, relPath: crumb.relPath ?? null });
  }

  function openByPath(packId: string, relPath: string, anchor?: string | null, newTab = false) {
    const resolved = wikiResolvePath(packId, relPath);
    if (resolved?.docUid) {
      loadDocument(resolved.docUid, { anchor, newTab, packId });
    }
  }

  function handleSelectNavNode(node: WikiNavNode) {
    if (node.doc_uid) {
      loadDocument(node.doc_uid);
    } else if (node.rel_path && activePackId()) {
      openByPath(activePackId()!, node.rel_path);
    }
  }

  function handleNewTab() {
    const created = createEmptyWikiTab(t("info.wiki.untitledTab"), activePackId());
    tabs.set([...tabs(), created]);
    activeTabId.set(created.id);
    currentDoc.set(null);
    docSkillLinks.set([]);
  }

  function handleSwitchTab(tabId: string) {
    if (tabId === activeTabId()) return;
    flushReaderNote?.();
    const target = tabs().find((tb) => tb.id === tabId);
    if (!target) return;
    activeTabId.set(tabId);
    if (target.docUid) {
      loadDocument(target.docUid, { anchor: target.anchor });
    } else {
      currentDoc.set(null);
      docSkillLinks.set([]);
    }
  }

  function handleCloseTab(tabId: string) {
    if (tabId === activeTabId()) flushReaderNote?.();
    const res = closeWikiTab(tabs(), activeTabId(), tabId);
    tabs.set(res.tabs);
    activeTabId.set(res.activeTabId);
    const nextTab = res.tabs.find((tb) => tb.id === res.activeTabId);
    if (nextTab?.docUid) {
      loadDocument(nextTab.docUid, { anchor: nextTab.anchor });
    } else {
      currentDoc.set(null);
      docSkillLinks.set([]);
    }
  }

  async function handleMountLocal() {
    const res = await wikiMountLocalDialog();
    if (!res.ok) {
      if (!res.cancelled && res.error) {
        showToast({ tone: "issues", text: res.error });
      }
      return;
    }
    loadPacks();
    bumpInfoRevision();
    if (res.pack) {
      activePackId.set(res.pack.pack_id);
      loadNavForPack(res.pack.pack_id);
      showToast({ tone: "success", text: t("info.wiki.mounted", { name: res.pack.name }) });
    }
  }

  async function handleImportKpack() {
    const res = await wikiImportKpackDialog();
    if (!res.ok) {
      if (!res.cancelled && res.error) {
        showToast({ tone: "issues", text: res.error });
      }
      return;
    }
    loadPacks();
    bumpInfoRevision();
    if (res.pack) {
      activePackId.set(res.pack.pack_id);
      loadNavForPack(res.pack.pack_id);
      showToast({ tone: "success", text: t("info.wiki.imported", { name: res.pack.name }) });
    }
  }

  async function handleSync(packId?: string | null) {
    if (syncing()) return;
    syncing.set(true);
    try {
      const res = await wikiSyncPack(packId ?? activePackId());
      if (res.ok) {
        const parsedCount = res.reports.reduce((acc, r) => acc + (r.files_parsed ?? 0), 0);
        loadPacks();
        const curDoc = currentDoc();
        if (curDoc) loadDocument(curDoc.doc_uid, { anchor: activeAnchor() });
        showToast({ tone: "success", text: t("info.wiki.synced", { parsed: parsedCount }) });
      } else {
        showToast({ tone: "issues", text: res.error ?? t("info.wiki.syncFailed") });
      }
    } finally {
      syncing.set(false);
    }
  }

  function confirmRemovePack() {
    const target = removeTarget();
    if (!target) return;
    removeTarget.set(null);
    const res = wikiRemovePack(target.pack_id);
    if (res.ok) {
      showToast({ tone: "success", text: t("info.wiki.packRemoved", { name: target.name }) });
      if (currentDoc()?.pack_id === target.pack_id) {
        currentDoc.set(null);
      }
      loadPacks();
      bumpInfoRevision();
    } else if (res.error) {
      showToast({ tone: "issues", text: res.error });
    }
  }

  function handleSaveSnippetDraft(code: string, language: string) {
    const doc = currentDoc();
    if (!doc) return;
    const primarySkill = docSkillLinks()[0]?.skill_node_id ?? null;
    const res = wikiSaveSnippetDraft(doc.doc_uid, doc.title, code, language, primarySkill);
    if (res.ok) {
      bumpSnippetsRevision();
      const savedPath = res.result?.rel_path ?? res.result?.path ?? "snippets/drafts/";
      showToast({ tone: "success", text: t("info.wiki.savedSnippetDraft", { path: savedPath }) });
    } else {
      showToast({ tone: "issues", text: res.error ?? t("info.wiki.saveSnippetFailed") });
    }
  }

  // Load packs and workspace context when entering the Wiki tab
  effect(() => {
    if (!props.active) return;
    void infoRevision();
    loadPacks();
  });

  effect(() => {
    if (!props.active) return;
    void snippetsRevision();
    loadWorkspaceContext();
  });

  // Live sidebar search
  effect(() => {
    const q = searchQuery().trim();
    if (!q) {
      searchHits.set([]);
      return;
    }
    const hits = wikiSearch(q, { packId: activePackId(), limit: 30 });
    searchHits.set(hits);
  });

  // Handle cross-space navigation requests (`goInfoWiki(...)`)
  let lastFocusSeq = 0;
  effect(() => {
    const req = wikiFocusTarget();
    if (!props.active || !req || req.seq === lastFocusSeq) return;
    lastFocusSeq = req.seq;
    untracked(() => {
      if (req.searchQuery) {
        searchQuery.set(req.searchQuery);
        sidebarOpen.set(true);
      }
      if (req.docUid) {
        loadDocument(req.docUid, { anchor: req.anchor ?? null });
      } else if (req.packId && req.relPath) {
        openByPath(req.packId, req.relPath, req.anchor ?? null);
      } else if (req.packId) {
        activePackId.set(req.packId);
        loadNavForPack(req.packId);
      }
    });
  });

  // Keyboard shortcuts: Cmd+T (new tab), Cmd+W (close tab), Cmd+F / `/` (in-page find)
  keymap.bind(
    {
      "mod+t": () => {
        if (!props.active || packs().length === 0) return false;
        handleNewTab();
        return true;
      },
      "mod+w": () => {
        if (!props.active || tabs().length === 0) return false;
        const cur = activeTabId();
        if (cur) handleCloseTab(cur);
        return true;
      },
      "mod+f": () => {
        if (!props.active || !currentDoc()) return false;
        findRequest.set(findRequest() + 1);
        return true;
      },
      "/": () => {
        if (!props.active || !currentDoc()) return false;
        findRequest.set(findRequest() + 1);
        return true;
      },
      "[": () => {
        if (!props.active || !neighbours().prev) return false;
        openPage(neighbours().prev!);
        return true;
      },
      "]": () => {
        if (!props.active || !neighbours().next) return false;
        openPage(neighbours().next!);
        return true;
      },
    },
    { when: "notEditing" },
  );

  cleanup(() => {
    flushReaderNote?.();
  });

  const packMenuEntries = computed<MenuEntry[]>(() => {
    const entries: MenuEntry[] = packs().map((p) => ({
      id: `pack:${p.pack_id}`,
      label: p.name,
      icon: p.kind === "local_dir" ? "folder" : p.kind === "kpack" ? "package" : "sparkles",
    }));
    entries.push({ separator: true, id: "sep-actions" });
    entries.push({ id: "action:mount", label: t("info.wiki.mountLocal"), icon: "folderPlus" });
    entries.push({ id: "action:import", label: t("info.wiki.importKpack"), icon: "upload" });
    if (activePack()) {
      entries.push({ separator: true, id: "sep-remove" });
      entries.push({ id: "action:remove", label: t("info.wiki.removePack"), icon: "trash", destructive: true });
    }
    return entries;
  });

  function handlePackMenuSelect(id: string) {
    if (id.startsWith("pack:")) {
      const pid = id.slice(5);
      activePackId.set(pid);
      loadNavForPack(pid);
    } else if (id === "action:mount") {
      void handleMountLocal();
    } else if (id === "action:import") {
      void handleImportKpack();
    } else if (id === "action:remove" && activePack()) {
      removeTarget.set(activePack()!);
    }
  }

  function toggleExpand(key: string) {
    const next = new Set(expandedKeys());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedKeys.set(next);
  }

  return (
    <View testID="wiki-view" style={{ flex: 1, minHeight: 0, flexDirection: "column" }} class="bg-card">
      <If
        when={packs().length > 0}
        else={
          <EmptyState
            icon="bookOpen"
            title={t("info.wiki.empty.title")}
            hint={t("info.wiki.empty.desc")}
            action={
              <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: SPACE[8] }}>
                <Btn
                  testID="wiki-empty-mount-local"
                  variant="primary"
                  icon="folderPlus"
                  label={t("info.wiki.empty.mountLocal")}
                  onPress={() => void handleMountLocal()}
                />
                <Btn
                  testID="wiki-empty-import-kpack"
                  variant="outline"
                  icon="upload"
                  label={t("info.wiki.empty.importKpack")}
                  onPress={() => void handleImportKpack()}
                />
                <Btn
                  testID="wiki-empty-browse-plugins"
                  variant="ghost"
                  icon="package"
                  label={t("info.wiki.empty.browsePlugins")}
                  onPress={() => (props.onBrowsePacks ? props.onBrowsePacks() : openToolsCatalog("knowledge_pack"))}
                />
              </View>
            }
          />
        }
      >
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
          {/* ── Left Collapsible TOC Sidebar ── */}
          <If when={sidebarOpen()}>
            <View
              testID="wiki-toc-sidebar"
              class="border-border bg-card"
              style={{
                width: SIDEBAR_WIDTH,
                flexShrink: 0,
                borderRightWidth: 1,
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              {/* Pack selector & sync row */}
              <View
                class="border-border"
                style={{
                  height: ROW.table,
                  paddingHorizontal: SPACE[8],
                  borderBottomWidth: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE[6],
                }}
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppMenu
                    entries={packMenuEntries()}
                    onSelect={handlePackMenuSelect}
                    trigger={
                      <View
                        testID="wiki-pack-selector"
                        class={`hover:bg-muted ${FOCUS_RING}`}
                        style={{
                          height: CONTROL.md,
                          paddingHorizontal: SPACE[8],
                          borderRadius: RADIUS.sm,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[6],
                          ...colorTransition(),
                        }}
                      >
                        <Icon name="bookOpen" size="sm" tone="primary" />
                        <TruncText
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontSize: FONT_SIZE.caption,
                            lineHeight: LINE_HEIGHT.caption,
                            fontWeight: FONT_WEIGHT.semibold,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                          class="text-foreground"
                        >
                          {activePack()?.name ?? ""}
                        </TruncText>
                        <If when={Boolean(activePack())}>
                          <Text
                            style={{
                              fontSize: FONT_SIZE.micro,
                              fontVariant: ["tabular-nums"],
                              flexShrink: 0,
                            }}
                            class="text-muted-foreground"
                          >
                            {t("info.wiki.docCount", { count: activePack()!.doc_count })}
                          </Text>
                        </If>
                        <Icon name="chevronDown" size="sm" tone="muted-foreground" />
                      </View>
                    }
                  />
                </View>

                <View style={{ width: CONTROL.md, height: CONTROL.md, alignItems: "center", justifyContent: "center" }}>
                  <If when={!syncing()} else={<DelayedSpinner active size={14} />}>
                    <IconBtn
                      testID="wiki-sync-btn"
                      icon="refreshCw"
                      tooltip={tip(t("info.wiki.sync"))}
                      onPress={() => void handleSync(activePackId())}
                    />
                  </If>
                </View>
              </View>

              {/* Sidebar Search Box */}
              <View style={{ padding: SPACE[8], borderBottomWidth: 1 }} class="border-border">
                <View
                  class="bg-muted/60 border border-border"
                  style={{
                    height: CONTROL.md,
                    borderRadius: RADIUS.sm,
                    paddingHorizontal: SPACE[8],
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE[6],
                  }}
                >
                  <Icon name="search" size="sm" tone="muted-foreground" />
                  <Input
                    testID="wiki-search-input"
                    value={searchQuery()}
                    placeholder={t("info.wiki.searchPlaceholder")}
                    onChange={(e) => searchQuery.set(e.value)}
                    class="flex-1 bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ fontSize: FONT_SIZE.caption, height: CONTROL.sm }}
                  />
                  <If when={searchQuery().length > 0}>
                    <IconBtn
                      icon="x"
                      size="sm"
                      tooltip={tip(t("common.clear"))}
                      onPress={() => searchQuery.set("")}
                    />
                  </If>
                </View>
              </View>

              {/* Search Results OR Recursive TOC Tree */}
              <View
                style={{ flex: 1, minHeight: 0 }}
                ref={(r) => {
                  treeScrollBox = r;
                }}
              >
              <Scroll
                ref={(r) => {
                  treeScrollRef = r;
                }}
                style={{ flex: 1, minHeight: 0 }}
                contentStyle={{ padding: SPACE[6], gap: SPACE[2] }}
              >
                <If
                  when={searchQuery().trim().length > 0}
                  else={
                    <If
                      when={navTree().length > 0}
                      else={
                        <View style={{ padding: SPACE[12] }}>
                          <Text style={TYPE.caption} class="text-muted-foreground">
                            {t("info.wiki.tocEmpty")}
                          </Text>
                        </View>
                      }
                    >
                      <Each of={navTree()} key={(n, i) => wikiNavKey(n, 0, i)}>
                        {(n, i) => (
                          <WikiNavTreeNode
                            node={n()}
                            depth={0}
                            index={i()}
                            activeDocUid={currentDoc()?.doc_uid ?? null}
                            onSelectedRow={revealTreeRow}
                            expandedKeys={expandedKeys}
                            onToggleExpand={toggleExpand}
                            onSelectDoc={handleSelectNavNode}
                          />
                        )}
                      </Each>
                    </If>
                  }
                >
                  <If
                    when={searchHits().length > 0}
                    else={
                      <FilterEmpty
                        message={t("info.wiki.searchEmpty")}
                        onClear={() => searchQuery.set("")}
                        clearLabel={t("common.clear")}
                      />
                    }
                  >
                    <Each of={searchHits()} key={(h, i) => `${h.doc_uid}:${h.section_id}:${i}`}>
                      {(h) => (
                        <View
                          testID={`wiki-search-hit-${h().doc_uid}`}
                          onPress={() => loadDocument(h().doc_uid, { anchor: h().section_id !== "intro" ? h().section_id : null })}
                          class={`hover:bg-muted/70 ${FOCUS_RING}`}
                          style={{
                            paddingHorizontal: SPACE[8],
                            paddingVertical: SPACE[8],
                            borderRadius: RADIUS.sm,
                            gap: SPACE[4],
                            ...colorTransition(),
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                            <TruncText
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: FONT_SIZE.caption,
                                lineHeight: LINE_HEIGHT.caption,
                                fontWeight: FONT_WEIGHT.semibold,
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                              class="text-foreground"
                            >
                              {h().title}
                            </TruncText>
                            <If when={h().has_personal_note}>
                              <Icon name="filePenLine" size="sm" tone="primary" />
                            </If>
                          </View>
                          <If when={Boolean(h().heading_path)}>
                            <TruncText
                              style={{
                                fontSize: FONT_SIZE.micro,
                                lineHeight: LINE_HEIGHT.micro,
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                              class="text-muted-foreground"
                            >
                              {h().heading_path}
                            </TruncText>
                          </If>
                          <If when={Boolean(h().excerpt)}>
                            <Text
                              style={{
                                fontSize: FONT_SIZE.micro,
                                lineHeight: LINE_HEIGHT.micro,
                                numberOfLines: 2,
                                textOverflow: "ellipsis",
                              }}
                              class="text-secondary-foreground"
                            >
                              {h().excerpt}
                            </Text>
                          </If>
                        </View>
                      )}
                    </Each>
                  </If>
                </If>
              </Scroll>
              </View>
            </View>
          </If>

          {/* ── Center Reader Pane ── */}
          <View style={{ flex: 1, minWidth: 0, flexDirection: "column", minHeight: 0 }}>
            {/* Top Tab Bar + Sidebar/Find/Inspector Toggles */}
            <View
              testID="wiki-tab-bar"
              class="border-border bg-card"
              style={{
                height: ROW.table,
                paddingHorizontal: SPACE[8],
                borderBottomWidth: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE[6],
              }}
            >
              <IconBtn
                testID="wiki-sidebar-toggle"
                icon="panelLeft"
                tone={sidebarOpen() ? "foreground" : "secondary-foreground"}
                tooltip={tip(t("info.wiki.toggleSidebar"))}
                onPress={() => sidebarOpen.set(!sidebarOpen())}
              />

              {/* A plain row, not a horizontal Scroll: a press inside a horizontal scroll view left
                  wheel scrolling dead for the whole window (B-4). Tabs shrink to fit. */}
              <View style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], minWidth: 0 }}>
                  <Each of={tabs()} key={(tb) => tb.id}>
                    {(tb) => {
                      const isActive = () => tb().id === activeTabId();
                      return (
                        <View
                          testID={`wiki-tab-${tb().id}`}
                          class={isActive() ? `bg-muted ${FOCUS_RING}` : `hover:bg-muted/60 ${FOCUS_RING}`}
                          style={{
                            height: CONTROL.sm,
                            maxWidth: 180,
                            minWidth: 0,
                            flexShrink: 1,
                            paddingLeft: SPACE[8],
                            paddingRight: SPACE[4],
                            borderRadius: RADIUS.sm,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE[6],
                            ...colorTransition(),
                          }}
                        >
                          <View
                            onPress={() => handleSwitchTab(tb().id)}
                            style={{ flexShrink: 1, minWidth: 0, height: "100%", justifyContent: "center" }}
                          >
                            <Text
                              style={{
                                fontSize: FONT_SIZE.caption,
                                lineHeight: LINE_HEIGHT.caption,
                                fontWeight: isActive() ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                              class={isActive() ? "text-foreground" : "text-secondary-foreground"}
                            >
                              {tb().title}
                            </Text>
                          </View>
                          <View
                            testID={`wiki-tab-close-${tb().id}`}
                            onPress={() => handleCloseTab(tb().id)}
                            class="hover:bg-accent"
                            style={{
                              width: 18,
                              // token-exempt: compact inline tab close button
                              height: 18,
                              borderRadius: RADIUS.xs,
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            <Icon name="x" size="sm" tone="muted-foreground" />
                          </View>
                        </View>
                      );
                    }}
                  </Each>
                  <IconBtn
                    testID="wiki-new-tab-btn"
                    icon="plus"
                    size="sm"
                    tooltip={tip(t("info.wiki.newTab"), "mod+t")}
                    onPress={handleNewTab}
                  />
                </View>
              </View>

              <IconBtn
                testID="wiki-inpage-find-toggle"
                icon="search"
                disabled={!currentDoc()}
                tooltip={tip(t("info.wiki.inPageSearchPlaceholder"), "mod+f")}
                onPress={() => findRequest.set(findRequest() + 1)}
              />
              <IconBtn
                testID="wiki-note-jump"
                icon="filePenLine"
                disabled={!currentDoc()}
                tooltip={tip(t("info.wiki.note.jump"))}
                onPress={() => noteRequest.set(noteRequest() + 1)}
              />
            </View>

            {/* Document (the reader stays mounted; a tab without a page shows its empty state) */}
              <WikiReader
                doc={currentDoc()}
                empty={<EmptyState icon="bookOpen" title={t("info.wiki.selectPrompt")} />}
                pack={docPack()}
                ancestors={ancestors()}
                skillLinks={docSkillLinks()}
                skillNodes={skillNodeMap()}
                snippets={linkedWorkspaceSnippets()}
                prev={neighbours().prev}
                next={neighbours().next}
                anchor={activeAnchor()}
                viewKey={`${activeTabId() ?? ""}:${currentDoc()?.doc_uid ?? ""}`}
                restoreY={tabScrollY.get(`${activeTabId() ?? ""}:${currentDoc()?.doc_uid ?? ""}`) ?? 0}
                onScrollY={(y) => tabScrollY.set(`${activeTabId() ?? ""}:${currentDoc()?.doc_uid ?? ""}`, y)}
                noteRequest={noteRequest()}
                findRequest={findRequest()}
                canSaveSnippet={Boolean(info().root && info().snippetsEnabled && !info().readOnly)}
                onOpenSnippet={(slug) => jumpToSnippet(slug)}
                onOpenAncestor={openAncestor}
                onOpenPage={openPage}
                onOpenWikiLink={(packId, relPath, anchor) => openByPath(packId, relPath, anchor)}
                onSaveSnippetDraft={handleSaveSnippetDraft}
                registerNoteFlush={(flush) => {
                  flushReaderNote = flush;
                }}
              />
          </View>
        </View>
      </If>

      {/* Remove Pack Confirm Modal */}
      <Modal open={removeTarget() !== null} onClose={() => removeTarget.set(null)} width={420}>
        <View style={{ padding: SPACE[16], gap: SPACE[12] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
            <View
              style={{
                width: 32,
                height: CONTROL.lg,
                borderRadius: RADIUS.md,
                alignItems: "center",
                justifyContent: "center",
              }}
              class="bg-muted"
            >
              <Icon name="trash" size="md" tone="destructive" />
            </View>
            <View style={{ flex: 1, gap: SPACE[2] }}>
              <Text style={{ fontSize: FONT_SIZE.strong, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                {t("info.wiki.removePack")}
              </Text>
              <Text style={{ fontSize: FONT_SIZE.body }} class="text-secondary-foreground">
                {removeTarget() ? t("info.wiki.removePackConfirm", { name: removeTarget()!.name }) : ""}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
            <Btn variant="outline" label={t("common.cancel")} onPress={() => removeTarget.set(null)} />
            <Btn variant="danger" label={t("common.delete")} onPress={confirmRemovePack} />
          </View>
        </View>
      </Modal>
    </View>
  );
}
