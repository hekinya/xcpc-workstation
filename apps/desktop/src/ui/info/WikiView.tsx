// Offline Algorithm Wiki View (`docs/specs/info/wiki.md`).
// Shared inset panel (1px border-border dividers, zero nested cards):
// - Empty state: single centered EmptyState (Mount Local Folder / Import .kpack.tar.zst / Plugin Settings)
// - Left collapsible TOC sidebar: pack selector, sync button, search box, recursive expandable nav tree
// - Center reader pane: multi-tab bar (Cmd+T / Cmd+W), breadcrumbs, in-page find (Cmd+F / /),
//   doc header with clickable skill badges (0–100 proficiency -> Training -> Growth),
//   rendered Markdown (admonitions, tabbed blocks, xcpc-wiki://, xcpc-asset://, blocked remote images,
//   display/inline math via Preview.renderMathPreview + LRU cache, "Save as Snippet Draft" on code blocks),
//   and fixed TASL CC BY-SA 4.0 attribution footer.
// - Right collapsible inspector: auto-saved personal notes, linked skill nodes, linked workspace snippets.

import {
  cleanup,
  Clipboard,
  colorScheme,
  computed,
  effect,
  Image,
  keymap,
  openUrl,
  pixelRatio,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  type InputRef,
  type JSX,
} from "nsh";
import { Input } from "nsh/base";
import { PageImage } from "xcpc-workstation/native";
import { locale, resolveLocalized, t } from "../i18n";
import { Icon, type IconName } from "../Icon";
import {
  Btn,
  Chip,
  createTransientFlag,
  DelayedSpinner,
  FOCUS_RING,
  IconBtn,
  tip,
  TruncText,
} from "../kit";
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
  jumpToSkillNode,
  jumpToSnippet,
  openToolsCatalog,
  preview,
  snippetsRevision,
  wikiFocusTarget,
} from "../store";
import { MONO } from "../theme";
import { showToast } from "../Toast";
import {
  colorTransition,
  CONTROL,
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  RADIUS,
  ROW,
  SPACE,
  TYPE,
} from "../tokens";
import { fetchTrainingProgression } from "../training/progressionBridge";
import type { SkillNodeState } from "../training/progressionLogic";
import { formatRelativeTime, isSafeExternalUrl } from "./infoLogic";
import type {
  SkillWikiLink,
  TaslAttribution,
  WikiDoc,
  WikiNavNode,
  WikiNote,
  WikiPack,
  WikiSearchHit,
} from "./types";
import {
  wikiDeleteNote,
  wikiGetDoc,
  wikiGetNav,
  wikiGetNotes,
  wikiGetSkillLinksForDoc,
  wikiImportKpackDialog,
  wikiListPacks,
  wikiMountLocalDialog,
  wikiReadAsset,
  wikiRemovePack,
  wikiResolvePath,
  wikiSaveSnippetDraft,
  wikiSearch,
  wikiSyncPack,
  wikiUpsertNote,
} from "./wikiBridge";
import {
  assetPayloadToDataUri,
  buildWikiBreadcrumbs,
  closeWikiTab,
  countInPageMatches,
  createEmptyWikiTab,
  openDocInTabs,
  parseWikiInlineTokens,
  parseWikiMarkdownBlocks,
  wikiMathCache,
  type CachedMathPreview,
  type WikiMdBlock,
  type WikiMdInlineToken,
  type WikiTab,
} from "./wikiLogic";

/** Body line height for comfortable long-form reading. */
const READER_LINE_HEIGHT = 22; // token-exempt: reading leading for 13pt body text
const SIDEBAR_WIDTH = 268;
const INSPECTOR_WIDTH = 300;

function openExternalSafe(url: string | null | undefined) {
  if (!url || !isSafeExternalUrl(url)) return;
  void openUrl(url).catch(() => {});
}

// ── Math Renderer (Preview.renderMathPreview + LRU cache + monospace fallback) ─

function WikiMathFormula(props: { latex: string; display: boolean }) {
  const rendered = signal<CachedMathPreview | null>(null);

  effect(() => {
    const latex = props.latex.trim();
    if (!latex) {
      rendered.set(null);
      return;
    }
    const dark = colorScheme() === "dark";
    const scale = Math.max(1.5, (pixelRatio() || 1) * 1.5);
    const cacheKey = wikiMathCache.makeKey(latex, props.display, dark, scale);
    const hit = wikiMathCache.get(cacheKey);
    if (hit) {
      rendered.set(hit);
      return;
    }
    let cancelled = false;
    if (typeof preview.renderMathPreview === "function") {
      void preview
        .renderMathPreview(latex, props.display, dark, scale)
        .then((res) => {
          if (cancelled) return;
          const entry: CachedMathPreview = {
            key: res.key ?? "",
            width: Math.max(16, Math.min(props.display ? 680 : 320, res.width || 0)),
            height: Math.max(14, Math.min(props.display ? 260 : 48, res.height || 0)),
            error: res.error,
          };
          wikiMathCache.set(cacheKey, entry);
          rendered.set(entry);
        })
        .catch(() => {
          if (!cancelled) rendered.set(null);
        });
    }
    cleanup(() => {
      cancelled = true;
    });
  });

  if (props.display) {
    return (
      <View
        class="bg-muted/50"
        style={{
          borderRadius: RADIUS.sm,
          paddingHorizontal: SPACE[12],
          paddingVertical: SPACE[12],
          alignItems: "center",
        }}
      >
        <If
          when={Boolean(rendered()?.key)}
          else={
            <Text
              style={{
                fontSize: FONT_SIZE.body,
                lineHeight: LINE_HEIGHT.strong,
                fontFamily: MONO,
              }}
              class="text-foreground"
            >
              {props.latex}
            </Text>
          }
        >
          <View style={{ width: rendered()!.width, height: rendered()!.height, overflow: "hidden" }}>
            <PageImage
              layers={[{ key: rendered()!.key, left: 0, top: 0, width: 1, height: 1 }]}
              style={{ width: "100%", height: "100%" }}
            />
          </View>
        </If>
      </View>
    );
  }

  return (
    <Text class="bg-muted" style={{ fontFamily: MONO, fontSize: FONT_SIZE.caption }}>
      {` ${props.latex} `}
    </Text>
  );
}

// ── Local Offline Asset Image (`xcpc-asset://`) & Blocked Remote Image Card ──

interface CachedLocalAsset {
  uri: string;
  width: number;
  height: number;
}

const assetUriCache = new Map<string, CachedLocalAsset | null>();

function decodeBase64Prefix(b64: string, maxChars: number): string {
  try {
    return atob(b64.slice(0, maxChars));
  } catch {
    return "";
  }
}

function measureLocalAssetDataUri(uri: string): { width: number; height: number } {
  const comma = uri.indexOf(",");
  const header = comma > 0 ? uri.slice(0, comma) : "";
  const mime = header.match(/^data:([^;,]+)/i)?.[1]?.toLowerCase() ?? "";
  const isBase64 = /;base64$/i.test(header);
  const dataBase64 = isBase64 && comma > 0 ? uri.slice(comma + 1) : "";
  const MAX_W = 640;
  const MAX_H = 380;
  let natW = 520;
  let natH = 220;

  if (mime === "image/svg+xml" && dataBase64) {
    const head = decodeBase64Prefix(dataBase64, 2048);
    const wMatch = head.match(/\bwidth\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const hMatch = head.match(/\bheight\s*=\s*["'](\d+(?:\.\d+)?)(?:px)?["']/i);
    const vbMatch = head.match(/\bviewBox\s*=\s*["'][^"']*?\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*["']/i);
    if (wMatch && hMatch) {
      natW = Number(wMatch[1]);
      natH = Number(hMatch[1]);
    } else if (vbMatch) {
      natW = Number(vbMatch[1]);
      natH = Number(vbMatch[2]);
    }
  } else if (mime === "image/png" && dataBase64) {
    const bin = decodeBase64Prefix(dataBase64, 40);
    if (bin.length >= 24) {
      const w =
        ((bin.charCodeAt(16) << 24) |
          (bin.charCodeAt(17) << 16) |
          (bin.charCodeAt(18) << 8) |
          bin.charCodeAt(19)) >>>
        0;
      const h =
        ((bin.charCodeAt(20) << 24) |
          (bin.charCodeAt(21) << 16) |
          (bin.charCodeAt(22) << 8) |
          bin.charCodeAt(23)) >>>
        0;
      if (w > 0 && h > 0 && w < 20000 && h < 20000) {
        natW = w;
        natH = h;
      }
    }
  }

  if (!Number.isFinite(natW) || !Number.isFinite(natH) || natW <= 0 || natH <= 0) {
    return { width: 520, height: 220 };
  }
  const scale = Math.min(1, MAX_W / natW, MAX_H / natH);
  return {
    width: Math.max(48, Math.round(natW * scale)),
    height: Math.max(40, Math.round(natH * scale)),
  };
}

function WikiLocalImage(props: { alt: string; packId: string; relPath: string }) {
  const asset = signal<CachedLocalAsset | null>(null);
  const failed = signal(false);

  effect(() => {
    const key = `${props.packId}/${props.relPath}`;
    if (assetUriCache.has(key)) {
      const cached = assetUriCache.get(key) ?? null;
      asset.set(cached);
      failed.set(!cached);
      return;
    }
    const payload = wikiReadAsset(props.packId, props.relPath);
    const uri = assetPayloadToDataUri(payload);
    if (!uri) {
      assetUriCache.set(key, null);
      asset.set(null);
      failed.set(true);
      return;
    }
    const dims = measureLocalAssetDataUri(uri);
    const entry: CachedLocalAsset = { uri, width: dims.width, height: dims.height };
    assetUriCache.set(key, entry);
    asset.set(entry);
    failed.set(false);
  });

  return (
    <If
      when={Boolean(asset())}
      else={
        <View
          class="bg-muted/60 border border-border"
          style={{
            alignSelf: "flex-start",
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE[8],
            paddingHorizontal: SPACE[12],
            paddingVertical: SPACE[8],
            borderRadius: RADIUS.sm,
          }}
        >
          <Icon name="image" size="sm" tone="muted-foreground" />
          <Text style={TYPE.caption} class="text-muted-foreground">
            {failed()
              ? t("info.wiki.localImageFailed", { path: props.relPath })
              : props.alt || props.relPath}
          </Text>
        </View>
      }
    >
      <View style={{ gap: SPACE[6], alignItems: "flex-start", width: "100%" }}>
        <Image
          src={asset()!.uri}
          style={{
            width: asset()!.width,
            height: asset()!.height,
            maxWidth: "100%",
            objectFit: "contain",
            borderRadius: RADIUS.sm,
          }}
        />
        <If when={Boolean(props.alt.trim())}>
          <Text style={TYPE.micro} class="text-muted-foreground">
            {props.alt}
          </Text>
        </If>
      </View>
    </If>
  );
}

function WikiBlockedImageCard(props: { label: string; url?: string }) {
  return (
    <View
      testID="wiki-blocked-image"
      class="bg-muted/60 border border-border"
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[8],
        paddingHorizontal: SPACE[12],
        paddingVertical: SPACE[8],
        borderRadius: RADIUS.sm,
      }}
    >
      <Icon name="image" size="sm" tone="muted-foreground" />
      <Text style={TYPE.caption} class="text-secondary-foreground">
        {t("info.wiki.offlineImageBlocked", { label: props.label })}
      </Text>
      <If when={Boolean(props.url && isSafeExternalUrl(props.url))}>
        <Btn
          size="sm"
          variant="ghost"
          icon="externalLink"
          label={t("info.action.openInBrowser")}
          onPress={() => openExternalSafe(props.url)}
        />
      </If>
    </View>
  );
}

// ── Code Block with Copy + "Save as Snippet Draft" ───────────────────────────

function WikiCodeBlockView(props: {
  language: string;
  code: string;
  canSaveSnippet: boolean;
  onSaveSnippetDraft?: (code: string, language: string) => void;
}) {
  const copied = createTransientFlag(1400);
  const saved = createTransientFlag(1600);

  function copyCode() {
    void Clipboard.writeText(props.code)
      .then(() => copied.trigger())
      .catch(() => {});
  }

  function saveDraft() {
    props.onSaveSnippetDraft?.(props.code, props.language || "cpp");
    saved.trigger();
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
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
          <If when={props.canSaveSnippet && Boolean(props.onSaveSnippetDraft)}>
            <Btn
              testID="wiki-save-snippet-draft-btn"
              size="sm"
              variant="ghost"
              icon={saved.active() ? "check" : "fileCode"}
              label={t("info.wiki.saveSnippetDraft")}
              onPress={saveDraft}
            />
          </If>
          <Btn
            size="sm"
            variant="ghost"
            icon={copied.active() ? "check" : "copy"}
            label={copied.active() ? t("common.copied") : t("info.feed.copyCode")}
            onPress={copyCode}
          />
        </View>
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

// ── Inline & Block Markdown Renderer ─────────────────────────────────────────

function WikiInlineRichText(props: {
  text: string;
  baseClass?: string;
  onOpenWikiLink: (packId: string, relPath: string, anchor?: string) => void;
}) {
  const tokens = () => parseWikiInlineTokens(props.text);
  const textCls = props.baseClass ?? "text-foreground";

  function renderToken(tok: WikiMdInlineToken): JSX.Element {
    switch (tok.type) {
      case "text":
        return <Text>{tok.value}</Text>;
      case "bold":
        return <Text style={{ fontWeight: FONT_WEIGHT.semibold }}>{tok.value}</Text>;
      case "italic":
        return <Text style={{ fontStyle: "italic" }}>{tok.value}</Text>;
      case "code":
        return (
          <Text class="bg-muted" style={{ fontFamily: MONO, fontSize: FONT_SIZE.caption }}>
            {` ${tok.value} `}
          </Text>
        );
      case "math":
        return <WikiMathFormula latex={tok.value} display={false} />;
      case "wiki_link":
        return (
          <Text
            onPress={() => props.onOpenWikiLink(tok.packId, tok.relPath, tok.anchor)}
            style={{ textDecorationLine: "underline" }}
            class="text-primary"
          >
            {tok.label}
          </Text>
        );
      case "link":
        return (
          <Text
            onPress={() => openExternalSafe(tok.url)}
            style={{ textDecorationLine: "underline" }}
            class="text-primary"
          >
            {tok.label}
          </Text>
        );
      case "local_image":
        return (
          <Text class="text-secondary-foreground" style={{ fontFamily: MONO, fontSize: FONT_SIZE.caption }}>
            {`[${tok.alt || tok.relPath}]`}
          </Text>
        );
      case "blocked_image":
        return (
          <Text class="text-muted-foreground" style={{ fontSize: FONT_SIZE.caption }}>
            {t("info.wiki.offlineImageBlocked", { label: tok.label })}
          </Text>
        );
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

function admonitionIcon(kind: string): IconName {
  const k = kind.toLowerCase();
  if (k === "warning" || k === "caution" || k === "danger") return "triangleAlert";
  if (k === "bug" || k === "failure" || k === "error") return "circleAlert";
  if (k === "tip" || k === "hint" || k === "example") return "sparkles";
  if (k === "abstract" || k === "summary" || k === "quote") return "fileText";
  return "info";
}

function WikiAdmonitionBlock(props: {
  kind: string;
  state: "static" | "open" | "closed";
  title: string;
  blocks: WikiMdBlock[];
  activeAnchor?: string | null;
  canSaveSnippet: boolean;
  onOpenWikiLink: (packId: string, relPath: string, anchor?: string) => void;
  onSaveSnippetDraft?: (code: string, language: string) => void;
}) {
  const collapsible = () => props.state !== "static";
  const open = signal(props.state !== "closed");

  return (
    <View
      testID={`wiki-admonition-${props.kind}`}
      class="bg-muted/40 border-primary"
      style={{
        borderLeftWidth: 3,
        borderRadius: RADIUS.sm,
        paddingHorizontal: SPACE[12],
        paddingVertical: SPACE[8],
        gap: SPACE[8],
      }}
    >
      <View
        onPress={collapsible() ? () => open.set(!open()) : undefined}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[8],
        }}
      >
        <Icon name={admonitionIcon(props.kind)} size="sm" tone="primary" />
        <Text
          style={{
            flex: 1,
            fontSize: FONT_SIZE.body,
            lineHeight: LINE_HEIGHT.body,
            fontWeight: FONT_WEIGHT.semibold,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-foreground"
        >
          {props.title}
        </Text>
        <If when={collapsible()}>
          <Icon name={open() ? "chevronDown" : "chevronRight"} size="sm" tone="muted-foreground" />
        </If>
      </View>
      <If when={open()}>
        <WikiMarkdownBlocksView
          blocks={props.blocks}
          activeAnchor={props.activeAnchor}
          canSaveSnippet={props.canSaveSnippet}
          onOpenWikiLink={props.onOpenWikiLink}
          onSaveSnippetDraft={props.onSaveSnippetDraft}
        />
      </If>
    </View>
  );
}

function WikiTabbedBlock(props: {
  items: { label: string; blocks: WikiMdBlock[] }[];
  activeAnchor?: string | null;
  canSaveSnippet: boolean;
  onOpenWikiLink: (packId: string, relPath: string, anchor?: string) => void;
  onSaveSnippetDraft?: (code: string, language: string) => void;
}) {
  const activeIdx = signal(0);
  const current = computed(() => props.items[Math.min(activeIdx(), Math.max(0, props.items.length - 1))]);

  return (
    <View
      testID="wiki-tabbed-block"
      class="border border-border"
      style={{ borderRadius: RADIUS.md, overflow: "hidden" }}
    >
      <View
        class="bg-muted/40 border-border"
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          paddingHorizontal: SPACE[6],
          paddingVertical: SPACE[4],
          gap: SPACE[4],
        }}
      >
        <Each of={props.items} key={(it, i) => `${i}:${it.label}`}>
          {(it, idx) => {
            const isSel = () => activeIdx() === idx();
            return (
              <View
                testID={`wiki-tab-pill-${idx()}`}
                onPress={() => activeIdx.set(idx())}
                class={isSel() ? `bg-card ${FOCUS_RING}` : `hover:bg-muted ${FOCUS_RING}`}
                style={{
                  height: CONTROL.sm,
                  paddingHorizontal: SPACE[8],
                  borderRadius: RADIUS.sm,
                  justifyContent: "center",
                  ...colorTransition(),
                }}
              >
                <Text
                  style={{
                    fontSize: FONT_SIZE.caption,
                    lineHeight: LINE_HEIGHT.caption,
                    fontWeight: isSel() ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                  class={isSel() ? "text-foreground" : "text-secondary-foreground"}
                >
                  {it().label}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
      <If when={Boolean(current())}>
        <View style={{ padding: SPACE[12] }}>
          <WikiMarkdownBlocksView
            blocks={current()!.blocks}
            activeAnchor={props.activeAnchor}
            canSaveSnippet={props.canSaveSnippet}
            onOpenWikiLink={props.onOpenWikiLink}
            onSaveSnippetDraft={props.onSaveSnippetDraft}
          />
        </View>
      </If>
    </View>
  );
}

function WikiMarkdownBlocksView(props: {
  blocks: WikiMdBlock[];
  activeAnchor?: string | null;
  canSaveSnippet: boolean;
  onOpenWikiLink: (packId: string, relPath: string, anchor?: string) => void;
  onSaveSnippetDraft?: (code: string, language: string) => void;
}) {
  return (
    <View style={{ gap: SPACE[12] }}>
      <Each of={props.blocks} key={(_b, i) => `wb-${i}`}>
        {(b) => {
          const block = b();
          switch (block.type) {
            case "heading": {
              const isTarget = Boolean(props.activeAnchor && block.anchor === props.activeAnchor);
              const style =
                block.level <= 2
                  ? { fontSize: FONT_SIZE.title, lineHeight: LINE_HEIGHT.title, fontWeight: FONT_WEIGHT.semibold }
                  : block.level === 3
                    ? { fontSize: FONT_SIZE.strong, lineHeight: LINE_HEIGHT.strong, fontWeight: FONT_WEIGHT.semibold }
                    : { fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold };
              return (
                <View
                  style={{
                    marginTop: SPACE[8],
                    paddingHorizontal: isTarget ? SPACE[6] : 0,
                    paddingVertical: isTarget ? SPACE[2] : 0,
                    borderRadius: RADIUS.xs,
                  }}
                  class={isTarget ? "bg-primary/10" : undefined}
                >
                  <Text style={style} class="text-foreground">
                    {block.text}
                  </Text>
                </View>
              );
            }
            case "paragraph":
              return <WikiInlineRichText text={block.text} onOpenWikiLink={props.onOpenWikiLink} />;
            case "code":
              return (
                <WikiCodeBlockView
                  language={block.language}
                  code={block.code}
                  canSaveSnippet={props.canSaveSnippet}
                  onSaveSnippetDraft={props.onSaveSnippetDraft}
                />
              );
            case "math":
              return <WikiMathFormula latex={block.formula} display />;
            case "admonition":
              return (
                <WikiAdmonitionBlock
                  kind={block.kind}
                  state={block.state}
                  title={block.title}
                  blocks={block.blocks}
                  activeAnchor={props.activeAnchor}
                  canSaveSnippet={props.canSaveSnippet}
                  onOpenWikiLink={props.onOpenWikiLink}
                  onSaveSnippetDraft={props.onSaveSnippetDraft}
                />
              );
            case "tabs":
              return (
                <WikiTabbedBlock
                  items={block.items}
                  activeAnchor={props.activeAnchor}
                  canSaveSnippet={props.canSaveSnippet}
                  onOpenWikiLink={props.onOpenWikiLink}
                  onSaveSnippetDraft={props.onSaveSnippetDraft}
                />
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
                  <Each of={block.lines} key={(_l, idx) => `wq-${idx}`}>
                    {(l) => (
                      <WikiInlineRichText
                        text={l()}
                        baseClass="text-secondary-foreground"
                        onOpenWikiLink={props.onOpenWikiLink}
                      />
                    )}
                  </Each>
                </View>
              );
            case "list":
              return (
                <View style={{ gap: SPACE[6], paddingLeft: SPACE[8] }}>
                  <Each of={block.items} key={(_it, idx) => `wli-${idx}`}>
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
                          <WikiInlineRichText text={it()} onOpenWikiLink={props.onOpenWikiLink} />
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              );
            case "table":
              return (
                <View class="border border-border" style={{ width: "100%", borderRadius: RADIUS.sm, overflow: "hidden" }}>
                  <View class="bg-muted/50 border-border" style={{ flexDirection: "row", borderBottomWidth: 1 }}>
                    <Each of={block.headers} key={(_h, idx) => `wth-${idx}`}>
                      {(h) => (
                        <View style={{ flex: 1, minWidth: 100, paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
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
                  <Each of={block.rows} key={(_r, rIdx) => `wtr-${rIdx}`}>
                    {(r, rIdx) => (
                      <View
                        class="border-border"
                        style={{
                          flexDirection: "row",
                          borderBottomWidth: rIdx() < block.rows.length - 1 ? 1 : 0,
                        }}
                      >
                        <Each of={r()} key={(_c, cIdx) => `wtd-${cIdx}`}>
                          {(c) => (
                            <View style={{ flex: 1, minWidth: 100, paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                              <WikiInlineRichText
                                text={c()}
                                baseClass="text-secondary-foreground"
                                onOpenWikiLink={props.onOpenWikiLink}
                              />
                            </View>
                          )}
                        </Each>
                      </View>
                    )}
                  </Each>
                </View>
              );
            case "local_image":
              return <WikiLocalImage alt={block.alt} packId={block.packId} relPath={block.relPath} />;
            case "blocked_image":
              return <WikiBlockedImageCard label={block.label} url={block.url} />;
            case "hr":
              return <View class="bg-border" style={{ height: 1, marginVertical: SPACE[8] }} />;
          }
        }}
      </Each>
    </View>
  );
}

// ── Recursive TOC Tree Node ──────────────────────────────────────────────────

function WikiNavTreeNode(props: {
  node: WikiNavNode;
  depth: number;
  activeDocUid: string | null;
  expandedKeys: () => ReadonlySet<string>;
  onToggleExpand: (key: string) => void;
  onSelectDoc: (node: WikiNavNode) => void;
}) {
  const hasChildren = () => Boolean(props.node.children && props.node.children.length > 0);
  const nodeKey = () => props.node.doc_uid || props.node.rel_path || `${props.depth}:${props.node.title}`;
  const expanded = () => props.expandedKeys().has(nodeKey());
  const isSelected = () => Boolean(props.node.doc_uid && props.node.doc_uid === props.activeDocUid);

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
          <Each of={props.node.children!} key={(ch, i) => ch.doc_uid || ch.rel_path || `${props.depth + 1}:${i}:${ch.title}`}>
            {(ch) => (
              <WikiNavTreeNode
                node={ch()}
                depth={props.depth + 1}
                activeDocUid={props.activeDocUid}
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

// ── TASL Attribution Footer ──────────────────────────────────────────────────

function WikiTaslFooter(props: {
  doc: WikiDoc;
  pack: WikiPack | undefined;
}) {
  const attr = computed<TaslAttribution | null>(() => props.doc.attribution ?? props.pack?.attribution ?? null);
  const license = computed(() => props.doc.license || props.pack?.license || "CC BY-SA 4.0");
  const upstreamUrl = computed(() => props.doc.upstream_url || props.pack?.upstream_repo || attr()?.source || null);

  return (
    <View
      testID="wiki-tasl-footer"
      class="border-border bg-muted/30"
      style={{
        marginTop: SPACE[24],
        paddingTop: SPACE[12],
        paddingBottom: SPACE[12],
        paddingHorizontal: SPACE[12],
        borderTopWidth: 1,
        borderRadius: RADIUS.sm,
        gap: SPACE[6],
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE[12] }}>
        <Text style={TYPE.micro} class="text-secondary-foreground">
          {`${t("info.wiki.footer.license")}: ${license()}`}
        </Text>
        <If when={Boolean(attr()?.author)}>
          <Text style={TYPE.micro} class="text-muted-foreground">
            {`${t("info.wiki.footer.author")}: ${attr()!.author}`}
          </Text>
        </If>
        <If when={Boolean(attr()?.title)}>
          <Text style={TYPE.micro} class="text-muted-foreground">
            {`${t("info.wiki.footer.source")}: ${attr()!.title}`}
          </Text>
        </If>
      </View>

      <If when={Boolean(attr()?.sata_notice)}>
        <Text style={TYPE.micro} class="text-muted-foreground">
          {attr()!.sata_notice!}
        </Text>
      </If>

      <If when={Boolean(attr()?.extra_credits && attr()!.extra_credits!.length > 0)}>
        <View style={{ gap: SPACE[2] }}>
          <Each of={attr()!.extra_credits!} key={(_c, i) => `ec-${i}`}>
            {(credit) => (
              <Text style={TYPE.micro} class="text-muted-foreground">
                {credit()}
              </Text>
            )}
          </Each>
        </View>
      </If>

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE[8] }}>
        <If when={Boolean(attr()?.license_url && isSafeExternalUrl(attr()!.license_url))}>
          <Btn
            size="sm"
            variant="ghost"
            icon="scale"
            label={license()}
            onPress={() => openExternalSafe(attr()!.license_url)}
          />
        </If>
        <If when={Boolean(upstreamUrl() && isSafeExternalUrl(upstreamUrl()))}>
          <Btn
            size="sm"
            variant="ghost"
            icon="externalLink"
            label={attr()?.sata_notice ? t("info.wiki.footer.starUpstream") : t("info.wiki.footer.openUpstream")}
            onPress={() => openExternalSafe(upstreamUrl())}
          />
        </If>
      </View>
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
  const inspectorOpen = signal(true);
  const syncing = signal(false);

  // Search state (left sidebar)
  const searchQuery = signal("");
  const searchHits = signal<WikiSearchHit[]>([]);

  // Multi-tab reader state
  const tabs = signal<WikiTab[]>([]);
  const activeTabId = signal<string | null>(null);
  const currentDoc = signal<WikiDoc | null>(null);
  const docSkillLinks = signal<SkillWikiLink[]>([]);

  // In-page search state
  const inPageFindOpen = signal(false);
  const inPageFindQuery = signal("");
  let inPageInputRef: InputRef | null = null;

  // Personal notes state
  const docNotes = signal<WikiNote[]>([]);
  const noteDraft = signal("");
  const noteDirty = signal(false);
  const noteSaving = signal(false);
  const noteSavedFlag = createTransientFlag(1400);
  let noteSaveTimer: ReturnType<typeof setTimeout> | undefined;

  // Workspace skill proficiency & snippets for bidirectional linkage
  const skillNodeMap = signal<Map<string, SkillNodeState>>(new Map());
  const workspaceSnippets = signal<SnippetSummaryItem[]>([]);

  // Remove pack confirmation modal
  const removeTarget = signal<WikiPack | null>(null);

  const activePack = computed(() => packs().find((p) => p.pack_id === activePackId()) ?? packs()[0]);
  const activeTab = computed(() => tabs().find((tb) => tb.id === activeTabId()) ?? null);
  const activeAnchor = computed(() => activeTab()?.anchor ?? null);

  const parsedBlocks = computed<WikiMdBlock[]>(() => {
    const doc = currentDoc();
    if (!doc) return [];
    const blocks = parseWikiMarkdownBlocks(doc.body_md);
    if (
      blocks.length > 0 &&
      blocks[0].type === "heading" &&
      blocks[0].level === 1 &&
      blocks[0].text.trim().toLowerCase() === doc.title.trim().toLowerCase()
    ) {
      return blocks.slice(1);
    }
    return blocks;
  });

  const breadcrumbs = computed(() => {
    const doc = currentDoc();
    if (!doc) return [];
    return buildWikiBreadcrumbs(navTree(), doc.doc_uid, doc.rel_path);
  });

  const inPageMatchCount = computed(() => {
    const doc = currentDoc();
    if (!doc || !inPageFindQuery().trim()) return 0;
    return countInPageMatches(doc.body_md, inPageFindQuery());
  });

  const linkedWorkspaceSnippets = computed<SnippetSummaryItem[]>(() => {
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
      .slice(0, 6);
  });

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
    for (const node of tree.slice(0, 3)) {
      const k = node.doc_uid || node.rel_path || `0:${node.title}`;
      initialExpanded.add(k);
    }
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

  function flushNoteSave(docUidOverride?: string) {
    if (noteSaveTimer !== undefined) {
      clearTimeout(noteSaveTimer);
      noteSaveTimer = undefined;
    }
    if (!noteDirty()) return;
    const docUid = docUidOverride ?? currentDoc()?.doc_uid;
    if (!docUid) return;
    const body = noteDraft();
    noteDirty.set(false);
    noteSaving.set(true);
    const res = wikiUpsertNote(docUid, body, { anchorId: null, tags: [] });
    noteSaving.set(false);
    if (res.ok) {
      noteSavedFlag.trigger();
      docNotes.set(wikiGetNotes({ docUid }));
    }
  }

  function scheduleNoteSave() {
    if (noteSaveTimer !== undefined) clearTimeout(noteSaveTimer);
    noteSaveTimer = setTimeout(() => {
      noteSaveTimer = undefined;
      flushNoteSave();
    }, 800);
  }

  function loadDocument(docUid: string, opts?: { anchor?: string | null; newTab?: boolean; packId?: string }) {
    const prevDoc = untracked(currentDoc);
    if (prevDoc && prevDoc.doc_uid !== docUid) {
      flushNoteSave(prevDoc.doc_uid);
    }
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

    const links = doc.skill_links && doc.skill_links.length > 0 ? doc.skill_links : wikiGetSkillLinksForDoc(doc.doc_uid);
    docSkillLinks.set(links);

    const notes = doc.notes && doc.notes.length > 0 ? doc.notes : wikiGetNotes({ docUid: doc.doc_uid });
    docNotes.set(notes);
    noteDraft.set(notes[0]?.body_md ?? "");
    noteDirty.set(false);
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
    docNotes.set([]);
    noteDraft.set("");
    noteDirty.set(false);
    docSkillLinks.set([]);
  }

  function handleSwitchTab(tabId: string) {
    if (tabId === activeTabId()) return;
    flushNoteSave();
    const target = tabs().find((tb) => tb.id === tabId);
    if (!target) return;
    activeTabId.set(tabId);
    if (target.docUid) {
      loadDocument(target.docUid, { anchor: target.anchor });
    } else {
      currentDoc.set(null);
      docNotes.set([]);
      noteDraft.set("");
      docSkillLinks.set([]);
    }
  }

  function handleCloseTab(tabId: string) {
    if (tabId === activeTabId()) flushNoteSave();
    const res = closeWikiTab(tabs(), activeTabId(), tabId);
    tabs.set(res.tabs);
    activeTabId.set(res.activeTabId);
    const nextTab = res.tabs.find((tb) => tb.id === res.activeTabId);
    if (nextTab?.docUid) {
      loadDocument(nextTab.docUid, { anchor: nextTab.anchor });
    } else {
      currentDoc.set(null);
      docNotes.set([]);
      noteDraft.set("");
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

  function handleDeleteNote(noteId: string) {
    const doc = currentDoc();
    if (!doc) return;
    const res = wikiDeleteNote(noteId);
    if (res.ok) {
      const next = wikiGetNotes({ docUid: doc.doc_uid });
      docNotes.set(next);
      noteDraft.set(next[0]?.body_md ?? "");
      noteDirty.set(false);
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
        inPageFindOpen.set(true);
        setTimeout(() => inPageInputRef?.focus(), 0);
        return true;
      },
      "/": () => {
        if (!props.active || !currentDoc()) return false;
        inPageFindOpen.set(true);
        setTimeout(() => inPageInputRef?.focus(), 0);
        return true;
      },
      escape: () => {
        if (!props.active || !inPageFindOpen()) return false;
        inPageFindOpen.set(false);
        inPageFindQuery.set("");
        return true;
      },
    },
    { when: "notEditing" },
  );

  cleanup(() => {
    flushNoteSave();
    clearTimeout(noteSaveTimer);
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
              <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE[6], gap: SPACE[2] }}>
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
                      <Each of={navTree()} key={(n, i) => n.doc_uid || n.rel_path || `root:${i}:${n.title}`}>
                        {(n) => (
                          <WikiNavTreeNode
                            node={n()}
                            depth={0}
                            activeDocUid={currentDoc()?.doc_uid ?? null}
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

              <Scroll horizontal style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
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
              </Scroll>

              <IconBtn
                testID="wiki-inpage-find-toggle"
                icon="search"
                tone={inPageFindOpen() ? "primary" : "secondary-foreground"}
                tooltip={tip(t("info.wiki.inPageSearchPlaceholder"), "mod+f")}
                onPress={() => {
                  const next = !inPageFindOpen();
                  inPageFindOpen.set(next);
                  if (next) setTimeout(() => inPageInputRef?.focus(), 0);
                  else inPageFindQuery.set("");
                }}
              />
              <IconBtn
                testID="wiki-inspector-toggle"
                icon="panelRight"
                tone={inspectorOpen() ? "foreground" : "secondary-foreground"}
                tooltip={tip(t("info.wiki.toggleInspector"))}
                onPress={() => inspectorOpen.set(!inspectorOpen())}
              />
            </View>

            {/* In-Page Search Bar */}
            <If when={inPageFindOpen()}>
              <View
                testID="wiki-inpage-find-bar"
                class="border-border bg-muted/40"
                style={{
                  height: CONTROL.lg + 4,
                  paddingHorizontal: SPACE[12],
                  borderBottomWidth: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE[8],
                }}
              >
                <Icon name="search" size="sm" tone="muted-foreground" />
                <Input
                  ref={(r) => {
                    inPageInputRef = r;
                  }}
                  testID="wiki-inpage-find-input"
                  value={inPageFindQuery()}
                  placeholder={t("info.wiki.inPageSearchPlaceholder")}
                  onChange={(e) => inPageFindQuery.set(e.value)}
                  class="flex-1 bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ fontSize: FONT_SIZE.caption, height: CONTROL.sm }}
                />
                <If when={inPageFindQuery().trim().length > 0}>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.micro,
                      fontVariant: ["tabular-nums"],
                    }}
                    class="text-muted-foreground"
                  >
                    {t("info.wiki.inPageMatches", {
                      current: inPageMatchCount() > 0 ? 1 : 0,
                      total: inPageMatchCount(),
                    })}
                  </Text>
                </If>
                <IconBtn
                  icon="x"
                  size="sm"
                  tooltip={tip(t("common.close"))}
                  onPress={() => {
                    inPageFindOpen.set(false);
                    inPageFindQuery.set("");
                  }}
                />
              </View>
            </If>

            {/* Document Body */}
            <If
              when={Boolean(currentDoc())}
              else={
                <EmptyState
                  icon="bookOpen"
                  title={t("info.wiki.selectPrompt")}
                />
              }
            >
              <Scroll
                testID="wiki-reader-scroll"
                style={{ flex: 1, minHeight: 0 }}
                contentStyle={{
                  paddingHorizontal: SPACE[24],
                  paddingVertical: SPACE[20],
                  alignItems: "center",
                }}
              >
                <View style={{ width: "100%", maxWidth: 740, gap: SPACE[16] }}>
                  {/* Breadcrumbs */}
                  <If when={breadcrumbs().length > 0}>
                    <View
                      testID="wiki-breadcrumbs"
                      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE[4] }}
                    >
                      <Each of={breadcrumbs()} key={(bc, i) => `${i}:${bc.title}`}>
                        {(bc, idx) => (
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
                            <If when={idx() > 0}>
                              <Icon name="chevronRight" size="sm" tone="muted-foreground" />
                            </If>
                            <Text
                              onPress={
                                bc().docUid
                                  ? () => loadDocument(bc().docUid!)
                                  : bc().relPath && activePackId()
                                    ? () => openByPath(activePackId()!, bc().relPath!)
                                    : undefined
                              }
                              style={TYPE.micro}
                              class={idx() === breadcrumbs().length - 1 ? "text-foreground" : "text-muted-foreground"}
                            >
                              {bc().title}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>

                  {/* Document Header */}
                  <View style={{ gap: SPACE[8] }}>
                    <Text
                      testID="wiki-doc-title"
                      style={{
                        fontSize: FONT_SIZE.display,
                        lineHeight: LINE_HEIGHT.display,
                        fontWeight: FONT_WEIGHT.semibold,
                      }}
                      class="text-foreground"
                    >
                      {currentDoc()!.title}
                    </Text>

                    {/* Linked Skill Badges with 0–100 Proficiency (clickable -> Training -> Growth) */}
                    <If when={docSkillLinks().length > 0}>
                      <View
                        testID="wiki-doc-skill-badges"
                        style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE[6] }}
                      >
                        <Each of={docSkillLinks()} key={(lk) => lk.skill_node_id}>
                          {(lk) => {
                            const node = () => skillNodeMap().get(lk().skill_node_id);
                            const label = () => {
                              const n = node();
                              if (!n) return lk().skill_node_id;
                              const name = resolveLocalized(n.name) || n.id;
                              return `${name} ${Math.round(n.proficiency)}%`;
                            };
                            return (
                              <Chip
                                testID={`wiki-skill-badge-${lk().skill_node_id}`}
                                label={label()}
                                onPress={() => jumpToSkillNode(lk().skill_node_id, node()?.domain)}
                              />
                            );
                          }}
                        </Each>
                      </View>
                    </If>

                    {/* Tags */}
                    <If when={Boolean(currentDoc()!.tags && currentDoc()!.tags!.length > 0)}>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
                        <Each of={currentDoc()!.tags!} key={(tg) => tg}>
                          {(tg) => <Chip label={tg()} />}
                        </Each>
                      </View>
                    </If>
                  </View>

                  <View class="bg-border" style={{ height: 1 }} />

                  {/* Rendered Wiki Markdown Body */}
                  <View testID="wiki-reader-body">
                    <WikiMarkdownBlocksView
                      blocks={parsedBlocks()}
                      activeAnchor={activeAnchor()}
                      canSaveSnippet={Boolean(info().root && info().snippetsEnabled && !info().readOnly)}
                      onOpenWikiLink={(packId, relPath, anchor) => openByPath(packId, relPath, anchor)}
                      onSaveSnippetDraft={handleSaveSnippetDraft}
                    />
                  </View>

                  {/* Fixed TASL Attribution Footer */}
                  <WikiTaslFooter doc={currentDoc()!} pack={activePack()} />
                </View>
              </Scroll>
            </If>
          </View>

          {/* ── Right Collapsible Inspector Panel (Notes + Linked Skills + Linked Snippets) ── */}
          <If when={inspectorOpen()}>
            <View
              testID="wiki-inspector"
              class="border-border bg-card"
              style={{
                width: INSPECTOR_WIDTH,
                flexShrink: 0,
                borderLeftWidth: 1,
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: SPACE[12], gap: SPACE[16] }}>
                {/* 1. Personal Notes */}
                <View style={{ gap: SPACE[8] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[6] }}>
                    <Text
                      style={{
                        fontSize: FONT_SIZE.caption,
                        lineHeight: LINE_HEIGHT.caption,
                        fontWeight: FONT_WEIGHT.semibold,
                      }}
                      class="text-foreground"
                    >
                      {t("info.wiki.inspector.notes")}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                      <If when={noteSaving()}>
                        <Text style={TYPE.micro} class="text-muted-foreground">
                          {t("info.wiki.inspector.noteSaving")}
                        </Text>
                      </If>
                      <If when={!noteSaving() && noteSavedFlag.active()}>
                        <Text style={TYPE.micro} class="text-primary">
                          {t("info.wiki.inspector.noteSaved")}
                        </Text>
                      </If>
                      <If when={docNotes().length > 0}>
                        <IconBtn
                          testID="wiki-delete-note-btn"
                          icon="trash"
                          size="sm"
                          tooltip={tip(t("info.wiki.inspector.deleteNote"))}
                          onPress={() => handleDeleteNote(docNotes()[0].note_id)}
                        />
                      </If>
                    </View>
                  </View>

                  <If when={docNotes().some((n) => n.doc_status === "orphaned")}>
                    <View
                      class="bg-muted/60 border border-border"
                      style={{ padding: SPACE[8], borderRadius: RADIUS.sm }}
                    >
                      <Text style={TYPE.micro} class="text-secondary-foreground">
                        {t("info.wiki.inspector.noteOrphaned")}
                      </Text>
                    </View>
                  </If>

                  <If
                    when={Boolean(currentDoc())}
                    else={
                      <Text style={TYPE.caption} class="text-muted-foreground">
                        {t("info.wiki.selectPrompt")}
                      </Text>
                    }
                  >
                    <View
                      class="bg-muted/40 border border-border"
                      style={{ borderRadius: RADIUS.sm, padding: SPACE[8] }}
                    >
                      <Input
                        testID="wiki-note-input"
                        multiline
                        value={noteDraft()}
                        placeholder={t("info.wiki.inspector.notesPlaceholder")}
                        onChange={(e) => {
                          noteDraft.set(e.value);
                          noteDirty.set(true);
                          scheduleNoteSave();
                        }}
                        onBlur={() => flushNoteSave()}
                        class="bg-transparent text-foreground placeholder:text-muted-foreground"
                        style={{ minHeight: 140, fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.body }}
                      />
                    </View>
                    <If when={Boolean(docNotes()[0]?.updated_at)}>
                      <Text style={{ ...TYPE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                        {formatRelativeTime(docNotes()[0].updated_at, locale())}
                      </Text>
                    </If>
                  </If>
                </View>

                <View class="bg-border" style={{ height: 1 }} />

                {/* 2. Linked Skill Nodes */}
                <View style={{ gap: SPACE[8] }}>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.caption,
                      fontWeight: FONT_WEIGHT.semibold,
                    }}
                    class="text-foreground"
                  >
                    {t("info.wiki.inspector.skills")}
                  </Text>
                  <If
                    when={docSkillLinks().length > 0}
                    else={
                      <Text style={TYPE.caption} class="text-muted-foreground">
                        {t("info.wiki.inspector.skillsEmpty")}
                      </Text>
                    }
                  >
                    <View style={{ gap: SPACE[4] }}>
                      <Each of={docSkillLinks()} key={(lk) => lk.skill_node_id}>
                        {(lk) => {
                          const node = () => skillNodeMap().get(lk().skill_node_id);
                          return (
                            <View
                              testID={`wiki-inspector-skill-${lk().skill_node_id}`}
                              onPress={() => jumpToSkillNode(lk().skill_node_id, node()?.domain)}
                              class={`hover:bg-muted ${FOCUS_RING}`}
                              style={{
                                height: CONTROL.md,
                                paddingHorizontal: SPACE[8],
                                borderRadius: RADIUS.sm,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: SPACE[8],
                                ...colorTransition(),
                              }}
                            >
                              <Icon name="activity" size="sm" tone="primary" />
                              <TruncText
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  fontSize: FONT_SIZE.caption,
                                  lineHeight: LINE_HEIGHT.caption,
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                                class="text-foreground"
                              >
                                {node() ? resolveLocalized(node()!.name) || lk().skill_node_id : lk().skill_node_id}
                              </TruncText>
                              <If when={Boolean(node())}>
                                <Text
                                  style={{
                                    fontSize: FONT_SIZE.micro,
                                    fontVariant: ["tabular-nums"],
                                    flexShrink: 0,
                                  }}
                                  class="text-muted-foreground"
                                >
                                  {`${Math.round(node()!.proficiency)}%`}
                                </Text>
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </If>
                </View>

                <View class="bg-border" style={{ height: 1 }} />

                {/* 3. Linked Workspace Snippets */}
                <View style={{ gap: SPACE[8] }}>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.caption,
                      fontWeight: FONT_WEIGHT.semibold,
                    }}
                    class="text-foreground"
                  >
                    {t("info.wiki.inspector.snippets")}
                  </Text>
                  <If
                    when={linkedWorkspaceSnippets().length > 0}
                    else={
                      <Text style={TYPE.caption} class="text-muted-foreground">
                        {t("info.wiki.inspector.snippetsEmpty")}
                      </Text>
                    }
                  >
                    <View style={{ gap: SPACE[4] }}>
                      <Each of={linkedWorkspaceSnippets()} key={(sn) => sn.slug}>
                        {(sn) => (
                          <View
                            testID={`wiki-inspector-snippet-${sn().slug}`}
                            onPress={() => jumpToSnippet(sn().slug)}
                            class={`hover:bg-muted ${FOCUS_RING}`}
                            style={{
                              height: CONTROL.md,
                              paddingHorizontal: SPACE[8],
                              borderRadius: RADIUS.sm,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: SPACE[8],
                              ...colorTransition(),
                            }}
                          >
                            <Icon name="code" size="sm" tone="primary" />
                            <TruncText
                              style={{
                                flex: 1,
                                minWidth: 0,
                                fontSize: FONT_SIZE.caption,
                                lineHeight: LINE_HEIGHT.caption,
                                numberOfLines: 1,
                                textOverflow: "ellipsis",
                              }}
                              class="text-foreground"
                            >
                              {sn().title || sn().slug}
                            </TruncText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </Scroll>
            </View>
          </If>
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
