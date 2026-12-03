// Dynamic Feed View for Info Hub (`docs/specs/info/hub.md` §8.2).
// Shared inset list-detail panel (1px border-border divider, no nested cards):
// - Left: compact filter row (FTS5 search, source filter, all/unread/starred, mark-all-read)
//   and high-density scan rows (6pt brand dot, max-2-line title, source + tabular-nums time, star).
// - Right: fixed reader header (spacing-separated metadata, read/star/open-in-browser) +
//   max-width 720px sanitized Markdown body (zero remote image fetches).
// - Keyboard shortcuts: j/k/Up/Down, m, s, o, r.

import { Clipboard, computed, effect, keymap, openUrl, Scroll, signal, Text, View, type JSX } from "nsh";
import { Input } from "nsh/base";
import { locale, resolveLocalized, t } from "../i18n";
import { Icon } from "../Icon";
import {
  Btn,
  Chevron,
  createTransientFlag,
  FOCUS_RING,
  IconBtn,
  Segmented,
  tip,
  TruncText,
} from "../kit";
import { EmptyState, FilterEmpty } from "../layout";
import { AppMenu, type MenuEntry } from "../Menu";
import { bumpInfoRevision, infoRevision, infoSourceManagerOpen, preview } from "../store";
import { MONO } from "../theme";
import { showToast } from "../Toast";
import {
  colorTransition,
  CONTROL,
  FONT_SIZE,
  FONT_WEIGHT,
  GUTTER,
  LINE_HEIGHT,
  opacityTransition,
  RADIUS,
  SIDEBAR,
  SPACE,
  TOOLBAR,
  TYPE,
} from "../tokens";
import { requestSiteIcons, SiteIcon } from "./SiteIcon";
import {
  extractUrlHost,
  formatAbsoluteDateTime,
  formatRelativeTime,
  hasEnabledFeedSources,
  isFeedSourceKind,
  isSafeExternalUrl,
  parseInfoReport,
  parseInlineTokens,
  parseMarkdownBlocks,
  siteOriginKey,
  type MdBlock,
  type MdInlineToken,
} from "./infoLogic";
import type { FeedStatusFilter, InfoItem, InfoItemSummary, InfoSource } from "./types";

/** Body line height for long-form reading (one step above the UI's body leading). */
const READER_LINE_HEIGHT = 22; // token-exempt: reading leading for 13pt body text in the article pane

function openExternalSafe(url: string) {
  if (!isSafeExternalUrl(url)) return;
  void openUrl(url).catch(() => {});
}

function CodeBlock(props: { language: string; code: string }) {
  const copied = createTransientFlag(1400);
  function copyCode() {
    void Clipboard.writeText(props.code).then(() => copied.trigger()).catch(() => {});
  }
  return (
    <View
      class="bg-muted"
      style={{
        borderRadius: RADIUS.md,
        paddingHorizontal: SPACE[12],
        paddingVertical: SPACE[12],
        gap: SPACE[8],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
        <Text
          style={{
            fontSize: FONT_SIZE.micro,
            lineHeight: LINE_HEIGHT.micro,
            fontFamily: MONO,
          }}
          class="text-muted-foreground"
        >
          {props.language || "code"}
        </Text>
        <Btn
          size="sm"
          variant="ghost"
          icon={copied.active() ? "check" : "copy"}
          label={copied.active() ? t("common.copied") : t("info.feed.copyCode")}
          onPress={copyCode}
        />
      </View>
      <Scroll horizontal>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            lineHeight: LINE_HEIGHT.body,
            fontFamily: MONO,
          }}
          class="text-foreground"
        >
          {props.code}
        </Text>
      </Scroll>
    </View>
  );
}

function ImagePlaceholder(props: { alt: string; url: string }) {
  const label = () => props.alt.trim() || extractUrlHost(props.url) || t("info.feed.imageFallback");
  return (
    <View
      onPress={() => openExternalSafe(props.url)}
      class={`bg-muted/70 hover:bg-muted active:bg-accent/60 ${FOCUS_RING}`}
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[6],
        paddingHorizontal: SPACE[12],
        paddingVertical: SPACE[6],
        borderRadius: RADIUS.sm,
        ...colorTransition(),
      }}
    >
      <Icon name="image" size="sm" tone="secondary-foreground" />
      <Text
        style={{
          fontSize: FONT_SIZE.caption,
          lineHeight: LINE_HEIGHT.caption,
        }}
        class="text-secondary-foreground"
      >
        {t("info.feed.imagePlaceholder", { label: label() })}
      </Text>
    </View>
  );
}

/**
 * One paragraph: inline tokens render as spans of a single `<Text>`, so long lines wrap at the
 * reading measure instead of overflowing (`9a-polish.md` B-9).
 */
function InlineRichText(props: { text: string; baseClass?: string }) {
  const tokens = () => parseInlineTokens(props.text);
  const textCls = props.baseClass ?? "text-foreground";

  function renderToken(tok: MdInlineToken): JSX.Element {
    switch (tok.type) {
      case "text":
        return <Text>{tok.value}</Text>;
      case "bold":
        return <Text style={{ fontWeight: FONT_WEIGHT.semibold }}>{tok.value}</Text>;
      case "italic":
        return <Text style={{ fontStyle: "italic" }}>{tok.value}</Text>;
      case "code":
      case "math":
        return (
          <Text class="bg-muted" style={{ fontFamily: MONO, fontSize: FONT_SIZE.caption }}>
            {` ${tok.value} `}
          </Text>
        );
      case "link":
        return (
          <Text onPress={() => openExternalSafe(tok.url)} style={{ textDecorationLine: "underline" }} class="text-primary">
            {tok.label}
          </Text>
        );
      case "image": {
        const label = tok.alt.trim() || extractUrlHost(tok.url) || t("info.feed.imageFallback");
        return (
          <Text onPress={() => openExternalSafe(tok.url)} class="text-secondary-foreground" style={{ textDecorationLine: "underline" }}>
            {t("info.feed.imagePlaceholder", { label })}
          </Text>
        );
      }
    }
  }

  return (
    <Text style={{ fontSize: FONT_SIZE.body, lineHeight: READER_LINE_HEIGHT }} class={textCls}>
      <Each of={tokens()} key={(tok, i) => `${i}:${tok.type}`}>
        {(tok) => renderToken(tok())}
      </Each>
    </Text>
  );
}

function MarkdownReaderBody(props: { markdown: string; fallbackUrl: string }) {
  const blocks = computed<MdBlock[]>(() => parseMarkdownBlocks(props.markdown));

  // Reactive: the reader keeps this component while the selected article changes.
  return (
    <If
      when={blocks().length > 0}
      else={
        <View testID="info-reader-no-content" style={{ gap: SPACE[12], alignItems: "flex-start" }}>
          <Text style={TYPE.body} class="text-secondary-foreground">
            {t("info.feed.noContent")}
          </Text>
          {isSafeExternalUrl(props.fallbackUrl) && (
            <Btn
              size="sm"
              variant="outline"
              icon="externalLink"
              label={t("info.action.openInBrowser")}
              onPress={() => openExternalSafe(props.fallbackUrl)}
            />
          )}
        </View>
      }
    >
    <View style={{ gap: SPACE[16] }} testID="info-reader-body">
      <Each of={blocks()} key={(_b, i) => `blk-${i}`}>
        {(b) => {
          const block = b();
          switch (block.type) {
            case "heading": {
              const style =
                block.level <= 2
                  ? { fontSize: FONT_SIZE.title, lineHeight: LINE_HEIGHT.title, fontWeight: FONT_WEIGHT.semibold }
                  : block.level === 3
                    ? { fontSize: FONT_SIZE.strong, lineHeight: LINE_HEIGHT.strong, fontWeight: FONT_WEIGHT.semibold }
                    : { fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold };
              return (
                <Text style={[style, { marginTop: SPACE[8] }]} class="text-foreground">
                  {block.text}
                </Text>
              );
            }
            case "paragraph":
              return <InlineRichText text={block.text} />;
            case "code":
              return <CodeBlock language={block.language} code={block.code} />;
            case "math":
              return (
                <View
                  class="bg-muted/60"
                  style={{
                    borderRadius: RADIUS.sm,
                    paddingHorizontal: SPACE[12],
                    paddingVertical: SPACE[12],
                    alignItems: "center",
                  }}
                >
                  <Text
                    style={{
                      fontSize: FONT_SIZE.body,
                      lineHeight: LINE_HEIGHT.strong,
                      fontFamily: MONO,
                    }}
                    class="text-foreground"
                  >
                    {block.formula}
                  </Text>
                </View>
              );
            case "blockquote":
              return (
                <View
                  class="border-border"
                  style={{
                    borderLeftWidth: 2,
                    paddingLeft: SPACE[12],
                    paddingVertical: SPACE[2],
                    gap: SPACE[6],
                  }}
                >
                  <Each of={block.lines} key={(_l, idx) => `q-${idx}`}>
                    {(l) => <InlineRichText text={l()} baseClass="text-secondary-foreground" />}
                  </Each>
                </View>
              );
            case "list":
              return (
                <View style={{ gap: SPACE[6], paddingLeft: SPACE[8] }}>
                  <Each of={block.items} key={(_it, idx) => `li-${idx}`}>
                    {(it, idx) => (
                      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE[8] }}>
                        <Text
                          style={{
                            fontSize: FONT_SIZE.body,
                            lineHeight: LINE_HEIGHT.strong,
                            fontVariant: ["tabular-nums"],
                            flexShrink: 0,
                          }}
                          class="text-muted-foreground"
                        >
                          {block.ordered ? `${idx() + 1}.` : "•"}
                        </Text>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <InlineRichText text={it()} />
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              );
            case "table":
              return (
                <Scroll horizontal>
                  <View class="border border-border" style={{ borderRadius: RADIUS.sm, overflow: "hidden" }}>
                    <View class="bg-muted/50 border-border" style={{ flexDirection: "row", borderBottomWidth: 1 }}>
                      <Each of={block.headers} key={(_h, idx) => `th-${idx}`}>
                        {(h) => (
                          <View style={{ minWidth: 100, paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                            <Text
                              style={{
                                fontSize: FONT_SIZE.caption,
                                lineHeight: LINE_HEIGHT.caption,
                                fontWeight: FONT_WEIGHT.semibold,
                              }}
                              class="text-foreground"
                            >
                              {h()}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                    <Each of={block.rows} key={(_r, rIdx) => `tr-${rIdx}`}>
                      {(r) => (
                        <View class="border-border" style={{ flexDirection: "row", borderBottomWidth: 1 }}>
                          <Each of={r()} key={(_c, cIdx) => `td-${cIdx}`}>
                            {(c) => (
                              <View style={{ minWidth: 100, paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                                <Text
                                  style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
                                  class="text-secondary-foreground"
                                >
                                  {c()}
                                </Text>
                              </View>
                            )}
                          </Each>
                        </View>
                      )}
                    </Each>
                  </View>
                </Scroll>
              );
            case "image":
              return <ImagePlaceholder alt={block.alt} url={block.url} />;
            case "hr":
              return <View class="bg-border" style={{ height: 1, marginVertical: SPACE[8] }} />;
          }
        }}
      </Each>
    </View>
    </If>
  );
}

export function FeedView(props: {
  active: boolean;
  sources: InfoSource[];
  onOpenSourceManager: () => void;
  onBrowsePacks: () => void;
  onRefresh: () => void;
}) {
  const query = signal("");
  const sourceFilter = signal<string>("__all__");
  const statusFilter = signal<FeedStatusFilter>("all");
  const items = signal<InfoItemSummary[]>([]);
  const selectedId = signal<string | undefined>(undefined);
  const selectedDetail = signal<InfoItem | undefined>(undefined);
  const markAllFeedback = createTransientFlag(1600);

  const feedSources = computed(() => props.sources.filter((s) => s.enabled && isFeedSourceKind(s.kind)));
  /** A row's icon is its source's own (a news aggregator's, not each linked site's; 9A N-6). */
  const sourceById = computed(() => new Map(props.sources.map((s) => [s.id, s])));
  const sourceIconKey = (sourceId: string) => siteOriginKey(sourceById().get(sourceId)?.url);
  const sourceSeed = (sourceId: string, label: string) => extractUrlHost(sourceById().get(sourceId)?.url ?? "") || label;
  /** Filtered to one source: rows stop repeating its name. */
  const singleSource = computed(() => sourceFilter() !== "__all__");
  const hasEnabled = computed(() => hasEnabledFeedSources(props.sources));

  function loadItems() {
    if (!hasEnabled()) {
      items.set([]);
      selectedId.set(undefined);
      selectedDetail.set(undefined);
      return;
    }
    const srcId = sourceFilter() === "__all__" ? null : sourceFilter();
    const unreadOnly = statusFilter() === "unread";
    const starredOnly = statusFilter() === "starred";
    const q = query().trim() || null;
    const res = preview.infoListItems(srcId, unreadOnly, starredOnly, q, 200, 0);
    const list = parseInfoReport<InfoItemSummary[]>(res, []);
    items.set(list);
    requestSiteIcons([...new Set(list.map((it) => it.source_id))].map(sourceIconKey));
    const curId = selectedId();
    if (curId && list.some((it) => it.id === curId)) {
      const detail = parseInfoReport<InfoItem | null>(preview.infoGetItem(curId), null);
      if (detail) selectedDetail.set(detail);
    } else if (curId) {
      // The selection left the filtered list: nothing is opened implicitly (an article only
      // counts as read once the reader opens it on purpose).
      selectedId.set(undefined);
      selectedDetail.set(undefined);
    } else if (list.length === 0) {
      selectedId.set(undefined);
      selectedDetail.set(undefined);
    }
  }

  function selectItem(item: InfoItemSummary, markRead: boolean) {
    selectedId.set(item.id);
    if (markRead && !item.is_read) {
      const res = preview.infoMarkItemRead(item.id, true);
      if (res.ok) {
        items.set(items().map((it) => (it.id === item.id ? { ...it, is_read: true } : it)));
      }
    }
    const detail = parseInfoReport<InfoItem | null>(preview.infoGetItem(item.id), null);
    if (detail) {
      selectedDetail.set(markRead ? { ...detail, is_read: true } : detail);
    } else {
      selectedDetail.set({
        ...item,
        is_read: markRead ? true : item.is_read,
        content_md: item.summary_md,
      });
    }
  }

  function toggleRead(item: InfoItemSummary) {
    const next = !item.is_read;
    const res = preview.infoMarkItemRead(item.id, next);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.feed.markRead") });
      return;
    }
    items.set(items().map((it) => (it.id === item.id ? { ...it, is_read: next } : it)));
    const cur = selectedDetail();
    if (cur && cur.id === item.id) {
      selectedDetail.set({ ...cur, is_read: next });
    }
    if (statusFilter() === "unread" && next) {
      loadItems();
    }
  }

  function toggleStar(item: InfoItemSummary) {
    const next = !item.is_starred;
    const res = preview.infoSetItemStar(item.id, next);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.feed.star") });
      return;
    }
    items.set(items().map((it) => (it.id === item.id ? { ...it, is_starred: next } : it)));
    const cur = selectedDetail();
    if (cur && cur.id === item.id) {
      selectedDetail.set({ ...cur, is_starred: next });
    }
    if (statusFilter() === "starred" && !next) {
      loadItems();
    }
  }

  function handleMarkAllRead() {
    const srcId = sourceFilter() === "__all__" ? null : sourceFilter();
    const res = preview.infoMarkAllRead(srcId);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.feed.markAllRead") });
      return;
    }
    markAllFeedback.trigger();
    bumpInfoRevision();
  }

  effect(() => {
    if (!props.active) return;
    void infoRevision();
    void props.sources.length;
    void sourceFilter();
    void statusFilter();
    void query();
    loadItems();
  });

  // Reset source filter if the filtered source was removed/disabled.
  effect(() => {
    const cur = sourceFilter();
    if (cur !== "__all__" && !feedSources().some((s) => s.id === cur)) {
      sourceFilter.set("__all__");
    }
  });

  function stepSelection(delta: number) {
    const list = items();
    if (list.length === 0) return;
    const curIdx = list.findIndex((it) => it.id === selectedId());
    const nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, curIdx + delta));
    if (list[nextIdx]) selectItem(list[nextIdx], true);
  }

  const canHandleKeys = () => props.active && !infoSourceManagerOpen() && hasEnabled();

  keymap.bind(
    {
      j: () => {
        if (canHandleKeys()) stepSelection(1);
      },
      down: () => {
        if (canHandleKeys()) stepSelection(1);
      },
      k: () => {
        if (canHandleKeys()) stepSelection(-1);
      },
      up: () => {
        if (canHandleKeys()) stepSelection(-1);
      },
      m: () => {
        if (!canHandleKeys()) return;
        const cur = selectedDetail();
        if (cur) toggleRead(cur);
      },
      s: () => {
        if (!canHandleKeys()) return;
        const cur = selectedDetail();
        if (cur) toggleStar(cur);
      },
      o: () => {
        if (!canHandleKeys()) return;
        const cur = selectedDetail();
        if (cur) openExternalSafe(cur.url);
      },
      r: () => {
        if (canHandleKeys()) props.onRefresh();
      },
    },
    { when: "notEditing" },
  );

  const sourceMenuEntries = computed<MenuEntry[]>(() => [
    { id: "__all__", label: t("info.feed.allSources"), checked: sourceFilter() === "__all__" },
    ...feedSources().map((s): MenuEntry => ({ id: s.id, label: resolveLocalized(s.name, locale()), checked: sourceFilter() === s.id })),
  ]);

  const currentSourceLabel = computed(() => {
    const cur = sourceFilter();
    if (cur === "__all__") return t("info.feed.allSources");
    const src = feedSources().find((s) => s.id === cur);
    return src ? resolveLocalized(src.name, locale()) : t("info.feed.allSources");
  });

  const hasFilterActive = () => query().trim().length > 0 || sourceFilter() !== "__all__" || statusFilter() !== "all";

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} testID="info-feed-view">
      <If
        when={hasEnabled()}
        else={
          <EmptyState
            testID="info-feed-empty"
            inset={TOOLBAR}
            icon="rss"
            title={t("info.feed.emptyNoSources.title")}
            hint={t("info.feed.emptyNoSources.desc")}
            action={
              <Btn
                testID="info-feed-empty-cta"
                variant="primary"
                icon="plus"
                label={t("info.feed.emptyNoSources.cta")}
                onPress={props.onOpenSourceManager}
              />
            }
            secondary={
              <Btn
                testID="info-feed-empty-browse"
                variant="outline"
                icon="download"
                label={t("info.feed.emptyNoSources.browse")}
                onPress={props.onBrowsePacks}
              />
            }
          />
        }
      >
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
          {/* Left list column */}
          <View
            testID="info-feed-list-pane"
            class="border-border"
            style={{
              width: SIDEBAR.list,
              flexShrink: 0,
              borderRightWidth: 1,
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            {/* Compact filter row */}
            <View
              class="border-border"
              style={{
                paddingHorizontal: SPACE[12],
                paddingVertical: SPACE[8],
                borderBottomWidth: 1,
                gap: SPACE[8],
                flexShrink: 0,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: CONTROL.md,
                    borderRadius: RADIUS.sm,
                    paddingLeft: SPACE[8],
                    paddingRight: SPACE[6],
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE[6],
                  }}
                >
                  <Icon name="search" size="sm" tone="muted-foreground" />
                  <Input
                    testID="info-feed-search"
                    value={query()}
                    placeholder={t("info.feed.searchPlaceholder")}
                    onChange={(e) => query.set(e.value)}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ flex: 1, height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                  {query().length > 0 && (
                    <IconBtn icon="x" tone="muted-foreground" onPress={() => query.set("")} />
                  )}
                </View>

                <AppMenu
                  entries={sourceMenuEntries()}
                  onSelect={(id) => sourceFilter.set(id)}
                  minWidth={180}
                  trigger={
                    <View
                      testID="info-feed-source-filter"
                      class={`border border-border bg-card hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                      style={{
                        height: CONTROL.md,
                        maxWidth: 120,
                        paddingLeft: SPACE[8],
                        paddingRight: SPACE[6],
                        borderRadius: RADIUS.sm,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE[4],
                        ...colorTransition(),
                      }}
                    >
                      <TruncText
                        style={{
                          fontSize: FONT_SIZE.caption,
                          lineHeight: LINE_HEIGHT.caption,
                          flexShrink: 1,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                        class="text-secondary-foreground"
                      >
                        {currentSourceLabel()}
                      </TruncText>
                      <Chevron size="sm" tone="muted-foreground" />
                    </View>
                  }
                />
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
                <Segmented
                  size="sm"
                  autoWidth
                  items={[
                    { value: "all" as const, label: t("info.feed.filter.all"), testID: "info-feed-filter-all" },
                    { value: "unread" as const, label: t("info.feed.filter.unread"), testID: "info-feed-filter-unread" },
                    { value: "starred" as const, label: t("info.feed.filter.starred"), testID: "info-feed-filter-starred" },
                  ]}
                  value={statusFilter()}
                  onChange={(v) => statusFilter.set(v)}
                />
                <IconBtn
                  testID="info-feed-mark-all-read"
                  icon={markAllFeedback.active() ? "check" : "checkCheck"}
                  tone={markAllFeedback.active() ? "primary" : "secondary-foreground"}
                  tooltip={tip(
                    markAllFeedback.active() ? t("info.feed.markedAllRead") : t("info.feed.markAllRead"),
                  )}
                  onPress={handleMarkAllRead}
                />
              </View>
            </View>

            {/* High-density item list */}
            <If
              when={items().length > 0}
              else={
                <FilterEmpty
                  message={t("info.feed.emptyFiltered")}
                  onClear={
                    hasFilterActive()
                      ? () => {
                          query.set("");
                          sourceFilter.set("__all__");
                          statusFilter.set("all");
                        }
                      : undefined
                  }
                />
              }
            >
              <Scroll style={{ flex: 1 }} contentInset={{ top: SPACE[6], bottom: SPACE[6] }}>
                <Each of={items()} key={(it) => it.id}>
                  {(it) => {
                    const row = () => it();
                    const isSelected = () => selectedId() === row().id;
                    // No publish date, no time: the fetch time would read 「3 分钟前」 on every row.
                    const ts = () => (row().published_at ? formatRelativeTime(row().published_at, locale()) : "");
                    const sourceLabel = () => resolveLocalized(row().source_name, locale()) || row().source_id;
                    const hovered = signal(false);
                    return (
                      <View
                        testID={`info-feed-row-${row().id}`}
                        onPress={() => selectItem(row(), true)}
                        onMouseEnter={() => hovered.set(true)}
                        onMouseLeave={() => hovered.set(false)}
                        class={isSelected() ? `bg-muted ${FOCUS_RING}` : `hover:bg-muted/60 active:bg-accent/50 ${FOCUS_RING}`}
                        style={{
                          marginHorizontal: SPACE[6],
                          paddingLeft: SPACE[12],
                          paddingRight: SPACE[6],
                          paddingVertical: SPACE[8],
                          borderRadius: RADIUS.sm,
                          gap: SPACE[4],
                          ...colorTransition(),
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE[8] }}>
                          <Text
                            style={{
                              flex: 1,
                              fontSize: FONT_SIZE.body,
                              lineHeight: LINE_HEIGHT.body,
                              numberOfLines: 2,
                              textOverflow: "ellipsis",
                            }}
                            class="text-foreground"
                          >
                            {row().title}
                          </Text>
                          {/* Unread dot sits at the trailing edge so titles keep one left edge. */}
                          <View
                            class={row().is_read ? "bg-transparent" : "bg-primary"}
                            style={{ width: 6, height: 6, borderRadius: RADIUS.full, marginTop: SPACE[6], flexShrink: 0 }}
                          />
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], height: CONTROL.sm }}>
                          <If when={!singleSource()}>
                            <>
                              <SiteIcon size={14} title={sourceLabel()} seed={sourceSeed(row().source_id, sourceLabel())} iconKey={sourceIconKey(row().source_id)} />
                              <TruncText style={{ ...TYPE.caption, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                                {sourceLabel()}
                              </TruncText>
                            </>
                          </If>
                          {ts() ? (
                            <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], flexShrink: 0 }} class="text-muted-foreground">
                              {ts()}
                            </Text>
                          ) : null}
                          <View style={{ flex: 1 }} />
                          <View style={{ opacity: row().is_starred || hovered() || isSelected() ? 1 : 0, ...opacityTransition("base") }}>
                            <IconBtn
                              testID={`info-feed-star-${row().id}`}
                              size="sm"
                              icon="star"
                              tone={row().is_starred ? "chart-4" : "muted-foreground"}
                              tooltip={tip(row().is_starred ? t("info.feed.unstar") : t("info.feed.star"))}
                              onPress={() => toggleStar(row())}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </Scroll>
            </If>
          </View>

          {/* Right reader pane */}
          <View style={{ flex: 1, minWidth: 0, flexDirection: "column" }} testID="info-feed-reader-pane">
            <If
              when={selectedDetail()}
              else={
                <View style={{ flex: 1 }} />
              }
            >
              {(detail) => {
                const item = () => detail();
                const absTime = () => (item().published_at ? formatAbsoluteDateTime(item().published_at) : "");
                const bodyMd = () => item().content_md || item().summary_md || "";
                return (
                  <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
                    {/* Fixed reader header */}
                    <View
                      class="border-border"
                      style={{
                        paddingHorizontal: GUTTER,
                        paddingVertical: SPACE[16],
                        borderBottomWidth: 1,
                        gap: SPACE[8],
                        flexShrink: 0,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE[16] }}>
                        <Text
                          testID="info-reader-title"
                          style={[TYPE.title, { flex: 1 }]}
                          class="text-foreground"
                        >
                          {item().title}
                        </Text>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
                          <IconBtn
                            testID="info-reader-toggle-read"
                            icon={item().is_read ? "mail" : "mailOpen"}
                            tone="secondary-foreground"
                            tooltip={tip(item().is_read ? t("info.feed.markUnread") : t("info.feed.markRead"), "m")}
                            onPress={() => toggleRead(item())}
                          />
                          <IconBtn
                            testID="info-reader-toggle-star"
                            icon="star"
                            tone={item().is_starred ? "chart-4" : "secondary-foreground"}
                            tooltip={tip(item().is_starred ? t("info.feed.unstar") : t("info.feed.star"), "s")}
                            onPress={() => toggleStar(item())}
                          />
                          <Btn
                            testID="info-reader-open-browser"
                            size="sm"
                            variant="outline"
                            icon="externalLink"
                            label={t("info.action.openInBrowser")}
                            tooltip={tip(t("info.action.openInBrowser"), "o")}
                            onPress={() => openExternalSafe(item().url)}
                          />
                        </View>
                      </View>

                      {/* Spacing-separated metadata (no dot/pipe dividers) */}
                      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[16] }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                          <SiteIcon
                            size={16}
                            title={resolveLocalized(item().source_name, locale()) || item().source_id}
                            seed={sourceSeed(item().source_id, resolveLocalized(item().source_name, locale()) || item().source_id)}
                            iconKey={sourceIconKey(item().source_id)}
                          />
                          <Text style={TYPE.caption} class="text-secondary-foreground">
                            {resolveLocalized(item().source_name, locale()) || item().source_id}
                          </Text>
                        </View>
                        {item().author ? (
                          <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
                            {item().author}
                          </Text>
                        ) : null}
                        {absTime() ? (
                          <Text
                            style={{
                              fontSize: FONT_SIZE.caption,
                              lineHeight: LINE_HEIGHT.caption,
                              fontVariant: ["tabular-nums"],
                            }}
                            class="text-muted-foreground"
                          >
                            {absTime()}
                          </Text>
                        ) : null}
                      </View>
                      {item().tags.length > 0 ? (
                        <View testID="info-reader-tags" style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
                          <Each of={item().tags} key={(tag) => tag}>
                            {(tag) => (
                              <View
                                class="bg-muted"
                                style={{
                                  paddingHorizontal: SPACE[6],
                                  paddingVertical: SPACE[2],
                                  borderRadius: RADIUS.xs,
                                }}
                              >
                                <Text
                                  style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro }}
                                  class="text-muted-foreground"
                                >
                                  {tag()}
                                </Text>
                              </View>
                            )}
                          </Each>
                        </View>
                      ) : null}
                    </View>

                    {/* Scrollable Markdown body (max-width: 720px) */}
                    <Scroll style={{ flex: 1 }}>
                      <View
                        style={{
                          width: "100%",
                          maxWidth: 720,
                          alignSelf: "center",
                          paddingHorizontal: GUTTER,
                          paddingVertical: SPACE[24],
                        }}
                      >
                        <MarkdownReaderBody markdown={bodyMd()} fallbackUrl={item().url} />
                      </View>
                    </Scroll>
                  </View>
                );
              }}
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
