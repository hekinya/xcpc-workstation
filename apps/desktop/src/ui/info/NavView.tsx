// Resource Navigation View for Info Hub (`docs/specs/info/hub.md` §8.3, `9a-polish.md` §3–§5).
// One fixed-height utility row (search + scrolling category chips), then sections: a fixed-column
// grid of equal-height tiles (site icon, name, one-line description) and borderless tables for
// `layout = "table"` categories. Copy values confirm in place without layout shift; pinning keeps
// the entry under the pointer still.

import { Clipboard, computed, effect, openUrl, Scroll, signal, Text, View, type ScrollRef, type ViewStyle } from "nsh";
import { Input } from "nsh/base";
import { locale, resolveLocalized, t, type Locale } from "../i18n";
import { Icon } from "../Icon";
import {
  Btn,
  Chip,
  createTransientFlag,
  FieldLabel,
  FOCUS_RING,
  IconBtn,
  tip,
  TruncText,
} from "../kit";
import { EmptyState, FilterEmpty } from "../layout";
import { DialogHeader, Modal } from "../Modal";
import { bumpInfoRevision, infoRevision, preview } from "../store";
import { MONO } from "../theme";
import { showToast } from "../Toast";
import {
  chevronTransition,
  colorTransition,
  CONTROL,
  FONT_SIZE,
  FONT_WEIGHT,
  GUTTER,
  LINE_HEIGHT,
  opacityTransition,
  RADIUS,
  ROW,
  SPACE,
  TOOLBAR,
  TYPE,
} from "../tokens";
import {
  distinctNavSourceCount,
  extractUrlHost,
  hasNavTableDetail,
  isSafeExternalUrl,
  matchesNavQuery,
  navGridGeometry,
  navIconKey,
  parseInfoReport,
  rankNavMatches,
  resolveNavTableColumns,
  validateCustomNavForm,
  type NavTableColumns,
} from "./infoLogic";
import { requestSiteIcons, SiteIcon } from "./SiteIcon";
import type {
  CustomNavInput,
  CustomNavPatch,
  InfoSource,
  NavCategoryGroup,
  NavEntry,
  NavListResult,
} from "./types";

const EMPTY_NAV: NavListResult = { pinned: [], categories: [] };

function openExternalSafe(url: string | null | undefined) {
  if (!isSafeExternalUrl(url)) return;
  void openUrl(url!.trim()).catch(() => {});
}

function copyTextToClipboard(value: string, onCopied: () => void) {
  void Clipboard.writeText(value)
    .then(() => onCopied())
    .catch(() => {});
}

/**
 * One-click copy pill with monospace `tabular-nums` value and zero-layout-shift
 * in-place transient `"已复制"` / `"Copied"` feedback.
 */
export function CopyPill(props: {
  value: string;
  label?: string;
  compact?: boolean;
  testID?: string;
}) {
  const copied = createTransientFlag(1600);

  const tooltipText = () =>
    props.label
      ? `${t("info.nav.copy")} ${props.label}: ${props.value}`
      : `${t("info.nav.copy")}: ${props.value}`;

  return (
    <View
      testID={props.testID}
      tooltip={tip(tooltipText())}
      onPress={() => copyTextToClipboard(props.value, () => copied.trigger())}
      class={`bg-muted/70 hover:bg-accent border border-border/70 ${FOCUS_RING}`}
      style={{
        position: "relative",
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        borderRadius: RADIUS.sm,
        paddingHorizontal: props.compact ? SPACE[6] : SPACE[8],
        height: props.compact ? 22 : 24,
        minWidth: 72,
        maxWidth: "100%",
        ...colorTransition(),
      }}
    >
      {/* In-flow content preserves exact width so switching to Copied causes zero shift */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[4],
          opacity: copied.active() ? 0 : 1,
          maxWidth: "100%",
        }}
      >
        <TruncText
          style={{
            fontFamily: MONO,
            fontSize: props.compact ? FONT_SIZE.micro : FONT_SIZE.caption,
            lineHeight: props.compact ? LINE_HEIGHT.micro : LINE_HEIGHT.caption,
            fontVariant: ["tabular-nums"],
            flexShrink: 1,
          }}
          class="text-foreground"
        >
          {props.value}
        </TruncText>
        <Icon name="copy" size="sm" tone="muted-foreground" />
      </View>

      <View
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: SPACE[4],
          opacity: copied.active() ? 1 : 0,
        }}
      >
        <Icon name="check" size="sm" tone="primary" />
        <Text
          style={{
            fontSize: props.compact ? FONT_SIZE.micro : FONT_SIZE.caption,
            lineHeight: props.compact ? LINE_HEIGHT.micro : LINE_HEIGHT.caption,
            fontWeight: FONT_WEIGHT.semibold,
          }}
          class="text-primary"
        >
          {t("info.nav.copied")}
        </Text>
      </View>
    </View>
  );
}

/**
 * Inline detail under an expanded entry (`9a-polish.md` P-6): only what the row does not already
 * show (the long `detail`, and tags), aligned to the name column and set at a comfortable measure.
 */
function NavDetailPanel(props: { entry: NavEntry; indent: number }) {
  const loc = () => locale();
  const detail = () => resolveLocalized(props.entry.detail, loc()).trim();

  return (
    <View
      testID={`info-nav-detail-${props.entry.id}`}
      style={{
        paddingLeft: props.indent,
        paddingRight: SPACE[12],
        paddingTop: SPACE[4],
        paddingBottom: SPACE[12],
        gap: SPACE[8],
      }}
    >
      {detail() ? (
        <Text
          style={{ ...TYPE.body, maxWidth: READING_MEASURE }}
          class="text-secondary-foreground"
        >
          {detail().replace(/\n{3,}/g, "\n\n")}
        </Text>
      ) : null}

      {props.entry.tags.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
          <Each of={props.entry.tags} key={(tag) => tag}>
            {(tag) => <Chip label={tag()} />}
          </Each>
        </View>
      ) : null}
    </View>
  );
}

function CustomLinkModal(props: {
  open: boolean;
  editing?: NavEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleVal = signal("");
  const urlVal = signal("");
  const copyValueVal = signal("");
  const copyLabelVal = signal("");
  const categoryVal = signal("");
  const metaVal = signal("");
  const descVal = signal("");
  const noteVal = signal("");
  const detailVal = signal("");
  const detailHeight = signal(76);
  const tagsVal = signal("");
  const errorMsg = signal<string | undefined>(undefined);

  effect(() => {
    if (!props.open) {
      errorMsg.set(undefined);
      return;
    }
    const ed = props.editing;
    if (ed) {
      const loc = locale();
      titleVal.set(ed.title);
      urlVal.set(ed.url ?? "");
      copyValueVal.set(ed.copy_value ?? "");
      copyLabelVal.set(resolveLocalized(ed.copy_label, loc));
      categoryVal.set(ed.category === "custom" ? "" : ed.category);
      metaVal.set(resolveLocalized(ed.meta, loc));
      descVal.set(resolveLocalized(ed.description, loc));
      noteVal.set(resolveLocalized(ed.note, loc));
      detailVal.set(resolveLocalized(ed.detail, loc));
      tagsVal.set(ed.tags.join(", "));
    } else {
      titleVal.set("");
      urlVal.set("");
      copyValueVal.set("");
      copyLabelVal.set("");
      categoryVal.set("");
      metaVal.set("");
      descVal.set("");
      noteVal.set("");
      detailVal.set("");
      detailHeight.set(76);
      tagsVal.set("");
    }
    errorMsg.set(undefined);
  });

  function submit() {
    const title = titleVal().trim();
    const url = urlVal().trim();
    const copyValue = copyValueVal().trim();
    const validationErr = validateCustomNavForm({ title, url, copy_value: copyValue });
    if (validationErr) {
      if (validationErr === "title_required") {
        errorMsg.set(t("info.nav.modal.titleRequired"));
      } else if (validationErr === "url_or_copy_required") {
        errorMsg.set(t("info.nav.modal.urlOrCopyRequired"));
      } else {
        errorMsg.set(t("info.nav.modal.urlInvalid"));
      }
      return;
    }

    const category = categoryVal().trim() || "custom";
    const description = descVal().trim();
    const copyLabel = copyLabelVal().trim();
    const meta = metaVal().trim();
    const note = noteVal().trim();
    const detail = detailVal().trim();
    const tags = tagsVal()
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const ed = props.editing;
    let res;
    if (ed) {
      const patch: CustomNavPatch = {
        title,
        url: url || null,
        category,
        description,
        tags,
        copy_value: copyValue || null,
        copy_label: copyLabel || null,
        meta: meta || null,
        note: note || null,
        detail: detail || null,
      };
      res = preview.infoUpdateCustomNav(ed.id, JSON.stringify(patch));
    } else {
      const input: CustomNavInput = {
        title,
        url: url || null,
        category,
        description: description || null,
        tags,
        copy_value: copyValue || null,
        copy_label: copyLabel || null,
        meta: meta || null,
        note: note || null,
        detail: detail || null,
      };
      res = preview.infoAddCustomNav(JSON.stringify(input));
    }

    if (!res.ok) {
      errorMsg.set(res.error ?? t("info.action.save"));
      return;
    }
    props.onSaved();
    props.onClose();
  }

  return (
    <Modal open={props.open} onClose={props.onClose} width={500} testID="info-custom-link-modal">
      <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
        <DialogHeader
          icon="globe"
          title={props.editing ? t("info.nav.modal.editTitle") : t("info.nav.modal.addTitle")}
        />
        <Scroll style={{ maxHeight: 460 }}>
          <View style={{ gap: SPACE[12], paddingRight: SPACE[4] }}>
            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.title")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
              >
                <Input
                  testID="info-custom-title-input"
                  value={titleVal()}
                  placeholder={t("info.nav.modal.titlePlaceholder")}
                  onChange={(e) => titleVal.set(e.value)}
                  onSubmit={submit}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
            </View>

            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.url")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
              >
                <Input
                  testID="info-custom-url-input"
                  value={urlVal()}
                  placeholder={t("info.nav.modal.urlPlaceholder")}
                  onChange={(e) => urlVal.set(e.value)}
                  onSubmit={submit}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
            </View>

            <View style={{ flexDirection: "row", gap: SPACE[12] }}>
              <View style={{ flex: 1.4, gap: SPACE[6] }}>
                <FieldLabel label={t("info.nav.modal.copyValue")} />
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
                >
                  <Input
                    testID="info-custom-copy-value-input"
                    value={copyValueVal()}
                    placeholder={t("info.nav.modal.copyValuePlaceholder")}
                    onChange={(e) => copyValueVal.set(e.value)}
                    onSubmit={submit}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body, fontFamily: MONO }}
                  />
                </View>
              </View>

              <View style={{ flex: 1, gap: SPACE[6] }}>
                <FieldLabel label={t("info.nav.modal.copyLabel")} />
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
                >
                  <Input
                    testID="info-custom-copy-label-input"
                    value={copyLabelVal()}
                    placeholder={t("info.nav.modal.copyLabelPlaceholder")}
                    onChange={(e) => copyLabelVal.set(e.value)}
                    onSubmit={submit}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                </View>
              </View>
            </View>

            <View style={{ flexDirection: "row", gap: SPACE[12] }}>
              <View style={{ flex: 1, gap: SPACE[6] }}>
                <FieldLabel label={t("info.nav.modal.category")} />
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
                >
                  <Input
                    testID="info-custom-category-input"
                    value={categoryVal()}
                    placeholder={t("info.nav.modal.categoryPlaceholder")}
                    onChange={(e) => categoryVal.set(e.value)}
                    onSubmit={submit}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                </View>
              </View>

              <View style={{ flex: 1, gap: SPACE[6] }}>
                <FieldLabel label={t("info.nav.modal.meta")} />
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
                >
                  <Input
                    testID="info-custom-meta-input"
                    value={metaVal()}
                    placeholder={t("info.nav.modal.metaPlaceholder")}
                    onChange={(e) => metaVal.set(e.value)}
                    onSubmit={submit}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                </View>
              </View>
            </View>

            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.description")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
              >
                <Input
                  testID="info-custom-desc-input"
                  value={descVal()}
                  placeholder={t("info.nav.modal.descriptionPlaceholder")}
                  onChange={(e) => descVal.set(e.value)}
                  onSubmit={submit}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
            </View>

            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.note")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
              >
                <Input
                  testID="info-custom-note-input"
                  value={noteVal()}
                  placeholder={t("info.nav.modal.notePlaceholder")}
                  onChange={(e) => noteVal.set(e.value)}
                  onSubmit={submit}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
            </View>

            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.detail")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  minHeight: 88,
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[8],
                  paddingVertical: SPACE[6],
                }}
              >
                <Input
                  testID="info-custom-detail-input"
                  multiline
                  value={detailVal()}
                  placeholder={t("info.nav.modal.detailPlaceholder")}
                  onContentSizeChange={(e) => {
                    const next = Math.max(76, Math.min(180, Math.ceil(e.size.height) + 8));
                    if (next !== detailHeight()) detailHeight.set(next);
                  }}
                  onChange={(e) => detailVal.set(e.value)}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{
                    height: detailHeight(),
                    fontSize: FONT_SIZE.body,
                    lineHeight: LINE_HEIGHT.body,
                  }}
                />
              </View>
            </View>

            <View style={{ gap: SPACE[6] }}>
              <FieldLabel label={t("info.nav.modal.tags")} />
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
              >
                <Input
                  testID="info-custom-tags-input"
                  value={tagsVal()}
                  placeholder={t("info.nav.modal.tagsPlaceholder")}
                  onChange={(e) => tagsVal.set(e.value)}
                  onSubmit={submit}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
            </View>
          </View>
        </Scroll>

        {errorMsg() && (
          <Text
            testID="info-custom-link-error"
            style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
            class="text-destructive"
          >
            {errorMsg()}
          </Text>
        )}

        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
          <Btn size="md" variant="ghost" label={t("common.cancel")} onPress={props.onClose} />
          <Btn
            testID="info-custom-link-submit"
            size="md"
            variant="primary"
            label={t("info.action.save")}
            onPress={submit}
          />
        </View>
      </View>
    </Modal>
  );
}


/** Fixed directory tile height: every row of the grid shares one rhythm (`9a-polish.md` S-4). */
export const NAV_TILE_HEIGHT = 56;
const TILE_PAD = 10; // token-exempt: centers the 32pt icon slot in the 56pt tile with SPACE[12] between columns
const GRID_GAP = SPACE[8];
const MIN_TILE_WIDTH = 220;
/** Section header (caption line + gap below) above a grid, for scroll compensation. */
const SECTION_HEADER = LINE_HEIGHT.caption + SPACE[8];
const SECTION_GAP = SPACE[24];
/** Comfortable reading measure for long directory details. */
const READING_MEASURE = 640;

function entryTooltip(entry: NavEntry, loc: Locale, sourceName: string | null): string {
  const parts = [entry.title];
  const desc = resolveLocalized(entry.description, loc).trim();
  if (desc) parts.push(desc);
  const note = resolveLocalized(entry.note, loc).trim();
  if (note) parts.push(note);
  const tail = [sourceName, entry.url ? extractUrlHost(entry.url) : ""].filter(Boolean).join("  ");
  if (tail) parts.push(tail);
  return parts.join("\n");
}

export function NavTile(props: {
  entry: NavEntry;
  width: number;
  /** Shown in the tooltip only when several sources feed the directory. */
  sourceName: string | null;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const hovered = signal(false);
  const tileCopied = createTransientFlag(1600);
  const loc = () => locale();
  const desc = () => resolveLocalized(props.entry.description, loc()).trim();
  const copyValue = () => props.entry.copy_value?.trim() || "";
  const copyLabel = () => resolveLocalized(props.entry.copy_label, loc()).trim();
  const hasUrl = () => isSafeExternalUrl(props.entry.url);
  const subtitle = () => desc() || resolveLocalized(props.entry.meta, loc()).trim() || (hasUrl() ? extractUrlHost(props.entry.url!) : "");

  function handleTilePress() {
    if (hasUrl()) {
      openExternalSafe(props.entry.url);
    } else if (copyValue()) {
      copyTextToClipboard(copyValue(), () => tileCopied.trigger());
    }
  }

  return (
    <View
      testID={`info-nav-tile-${props.entry.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={handleTilePress}
      tooltip={tip(entryTooltip(props.entry, loc(), props.sourceName))}
      class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
      style={{
        width: props.width,
        height: NAV_TILE_HEIGHT,
        borderRadius: RADIUS.md,
        paddingHorizontal: TILE_PAD,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[12],
        ...colorTransition(),
      }}
    >
      <SiteIcon
        title={props.entry.title}
        seed={props.entry.url ? extractUrlHost(props.entry.url) : props.entry.title}
        iconKey={navIconKey(props.entry)}
        inline={props.entry.icon?.startsWith("data:") ? props.entry.icon : null}
        outerRadius={RADIUS.md}
        outerPadding={TILE_PAD}
      />
      <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
        <TruncText
          style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }}
          class="text-foreground"
        >
          {props.entry.title}
        </TruncText>
        <TruncText style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class={tileCopied.active() ? "text-primary" : "text-muted-foreground"}>
          {tileCopied.active() ? t("info.nav.copied") : subtitle()}
        </TruncText>
      </View>

      {copyValue() && hasUrl() ? (
        <CopyPill testID={`info-nav-copy-${props.entry.id}`} value={copyValue()} label={copyLabel() || undefined} compact />
      ) : null}

      {/* Actions keep their slot (no reflow); only their opacity follows hover. */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[2],
          flexShrink: 0,
          opacity: hovered() ? 1 : 0,
          ...opacityTransition("base"),
        }}
      >
        <IconBtn
          testID={`info-nav-pin-${props.entry.id}`}
          size="sm"
          icon={props.entry.is_pinned ? "pinOff" : "pin"}
          tone="muted-foreground"
          tooltip={tip(props.entry.is_pinned ? t("info.nav.unpin") : t("info.nav.pin"))}
          onPress={() => props.onTogglePin(props.entry)}
        />
        {props.entry.is_custom && (
          <IconBtn
            testID={`info-nav-edit-${props.entry.id}`}
            size="sm"
            icon="pencil"
            tone="muted-foreground"
            tooltip={tip(t("common.edit"))}
            onPress={() => props.onEdit(props.entry)}
          />
        )}
        {props.entry.is_custom && (
          <IconBtn
            testID={`info-nav-delete-${props.entry.id}`}
            size="sm"
            icon="trash"
            tone="muted-foreground"
            tooltip={tip(t("common.delete"))}
            onPress={() => props.onDelete(props.entry)}
          />
        )}
      </View>
    </View>
  );
}

/** Table geometry shared by the header and rows so every column lines up. */
const TABLE_PAD_X = SPACE[12];
const TABLE_CHEVRON = 16;
const TABLE_ACTIONS = 76;
const TABLE_NAME_INDENT = TABLE_PAD_X + TABLE_CHEVRON + SPACE[12];

function NavTableRow(props: {
  entry: NavEntry;
  columns: NavTableColumns;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const hovered = signal(false);
  const expanded = signal(false);
  const loc = () => locale();
  const copyValue = () => props.entry.copy_value?.trim() || "";
  const copyLabel = () => resolveLocalized(props.entry.copy_label, loc()).trim() || props.columns.labels.copy;
  const meta = () => resolveLocalized(props.entry.meta, loc()).trim();
  const desc = () => resolveLocalized(props.entry.description, loc()).trim();
  const note = () => resolveLocalized(props.entry.note, loc()).trim();
  const hasUrl = () => isSafeExternalUrl(props.entry.url);
  // Only rows with something the row cannot show expand (`9a-polish.md` P-6).
  const canExpand = () => hasNavTableDetail(props.entry, loc());

  return (
    <View testID={`info-nav-row-wrap-${props.entry.id}`} class="border-border/70" style={{ borderTopWidth: 1 }}>
      <View
        testID={`info-nav-row-${props.entry.id}`}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onPress={canExpand() ? () => expanded.set(!expanded()) : undefined}
        class={canExpand() ? `hover:bg-muted/60 ${FOCUS_RING}` : undefined}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: ROW.list,
          paddingHorizontal: TABLE_PAD_X,
          paddingVertical: SPACE[8],
          gap: SPACE[12],
          borderRadius: RADIUS.sm,
          ...colorTransition(),
        }}
      >
        <View style={{ width: TABLE_CHEVRON, alignItems: "center", flexShrink: 0 }}>
          {canExpand() ? (
            <View style={{ transform: expanded() ? "rotate(90deg)" : "rotate(0deg)", ...chevronTransition() }}>
              <Icon name="chevronRight" size="sm" tone="muted-foreground" />
            </View>
          ) : null}
        </View>

        <View style={{ flex: 2, minWidth: 140 }}>
          <Text style={TYPE.body} class="text-foreground">
            {props.entry.title}
          </Text>
        </View>

        {props.columns.showCopy && (
          <View style={{ flex: 1.4, minWidth: 130, justifyContent: "center" }}>
            {copyValue() ? (
              <CopyPill testID={`info-nav-copy-${props.entry.id}`} value={copyValue()} label={copyLabel()} compact />
            ) : null}
          </View>
        )}

        {props.columns.showMeta && (
          <View style={{ flex: 1.1, minWidth: 90 }}>
            <TruncText style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-secondary-foreground">
              {meta()}
            </TruncText>
          </View>
        )}

        {props.columns.showDescription && (
          <View style={{ flex: 2.2, minWidth: 160 }}>
            <Text style={TYPE.caption} class="text-secondary-foreground">
              {desc()}
            </Text>
          </View>
        )}

        {props.columns.showNote && (
          <View style={{ flex: 1.6, minWidth: 120 }}>
            <Text style={TYPE.caption} class="text-muted-foreground">
              {note()}
            </Text>
          </View>
        )}

        <View
          style={{
            width: TABLE_ACTIONS,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: SPACE[2],
            flexShrink: 0,
          }}
        >
          <View style={{ flexDirection: "row", gap: SPACE[2], opacity: hovered() ? 1 : 0, ...opacityTransition("base") }}>
            <IconBtn
              testID={`info-nav-pin-${props.entry.id}`}
              size="sm"
              icon={props.entry.is_pinned ? "pinOff" : "pin"}
              tone="muted-foreground"
              tooltip={tip(props.entry.is_pinned ? t("info.nav.unpin") : t("info.nav.pin"))}
              onPress={() => props.onTogglePin(props.entry)}
            />
            {props.entry.is_custom && (
              <IconBtn
                testID={`info-nav-edit-${props.entry.id}`}
                size="sm"
                icon="pencil"
                tone="muted-foreground"
                tooltip={tip(t("common.edit"))}
                onPress={() => props.onEdit(props.entry)}
              />
            )}
          </View>
          {hasUrl() && (
            <IconBtn
              testID={`info-nav-open-${props.entry.id}`}
              size="sm"
              icon="externalLink"
              tone="muted-foreground"
              tooltip={tip(t("info.action.openInBrowser"))}
              onPress={() => openExternalSafe(props.entry.url)}
            />
          )}
        </View>
      </View>

      {expanded() && <NavDetailPanel entry={props.entry} indent={TABLE_NAME_INDENT} />}
    </View>
  );
}

/** A directory category laid out as a borderless table (`hub.md` §8.3, `9a-polish.md` P-6). */
export function NavTableSection(props: {
  group: NavCategoryGroup;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const columns = computed(() => resolveNavTableColumns(props.group, locale()));
  const header = (label: string, style: ViewStyle, testID?: string) => (
    <View testID={testID} style={style}>
      <Text style={TYPE.caption} class="text-muted-foreground">
        {label}
      </Text>
    </View>
  );

  return (
    <View testID={`info-nav-table-${props.group.id}`}>
      <View
        testID={`info-nav-table-header-${props.group.id}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          height: CONTROL.md,
          paddingHorizontal: TABLE_PAD_X,
          gap: SPACE[12],
        }}
      >
        <View style={{ width: TABLE_CHEVRON, flexShrink: 0 }} />
        {header(columns().labels.name, { flex: 2, minWidth: 140 })}
        {columns().showCopy && header(columns().labels.copy, { flex: 1.4, minWidth: 130 }, `info-nav-col-copy-${props.group.id}`)}
        {columns().showMeta && header(columns().labels.meta, { flex: 1.1, minWidth: 90 }, `info-nav-col-meta-${props.group.id}`)}
        {columns().showDescription &&
          header(columns().labels.description, { flex: 2.2, minWidth: 160 }, `info-nav-col-desc-${props.group.id}`)}
        {columns().showNote && header(columns().labels.note, { flex: 1.6, minWidth: 120 }, `info-nav-col-note-${props.group.id}`)}
        <View style={{ width: TABLE_ACTIONS, flexShrink: 0 }} />
      </View>

      <Each of={props.group.entries} key={(e) => e.id}>
        {(e) => (
          <NavTableRow
            entry={e()}
            columns={columns()}
            onTogglePin={props.onTogglePin}
            onEdit={props.onEdit}
            onDelete={props.onDelete}
          />
        )}
      </Each>
    </View>
  );
}

function SectionHeader(props: { label: string; count: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE[8], paddingLeft: TILE_PAD, height: LINE_HEIGHT.caption }}>
      <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-muted-foreground">
        {props.label}
      </Text>
      <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground/70">
        {String(props.count)}
      </Text>
    </View>
  );
}

function NavGrid(props: {
  entries: NavEntry[];
  tileWidth: number;
  keyPrefix: string;
  sourceName: (entry: NavEntry) => string | null;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: GRID_GAP }}>
      <Each of={props.entries} key={(e) => `${props.keyPrefix}${e.id}`}>
        {(e) => (
          <NavTile
            entry={e()}
            width={props.tileWidth}
            sourceName={props.sourceName(e())}
            onTogglePin={props.onTogglePin}
            onEdit={props.onEdit}
            onDelete={props.onDelete}
          />
        )}
      </Each>
    </View>
  );
}

export function NavView(props: {
  active: boolean;
  sources: InfoSource[];
  addLinkOpen: boolean;
  onCloseAddLink: () => void;
  onOpenAddLink: () => void;
  onBrowsePacks: () => void;
}) {
  const query = signal("");
  const selectedCategory = signal<string>("__all__");
  const allNav = signal<NavListResult>(EMPTY_NAV);
  const editingEntry = signal<NavEntry | undefined>(undefined);
  const contentWidth = signal(0);
  const scrollY = signal(0);
  let scrollRef: ScrollRef | undefined;

  function reloadNav() {
    const full = parseInfoReport<NavListResult>(preview.infoListNav(null, null, false), EMPTY_NAV);
    allNav.set(full);
    requestSiteIcons([...full.pinned, ...full.categories.flatMap((c) => c.entries)].map(navIconKey));
  }

  effect(() => {
    if (!props.active) return;
    void infoRevision();
    void props.sources.length;
    reloadNav();
  });

  // Client-side instant search & category filtering (matches title, url, copy_value, meta, note, detail, tags).
  const filteredNav = computed<NavListResult>(() => {
    const full = allNav();
    const cat = selectedCategory();
    const q = query().trim();
    const loc = locale();
    if (cat === "__all__" && !q) return full;

    const pinned = full.pinned.filter((e) => (cat === "__all__" || e.category === cat) && matchesNavQuery(e, q, loc));
    const categories = full.categories
      .filter((g) => cat === "__all__" || g.id === cat)
      .map((g) => ({ ...g, entries: rankNavMatches(g.entries.filter((e) => matchesNavQuery(e, q, loc)), q) }))
      .filter((g) => g.entries.length > 0);
    return { pinned, categories };
  });

  const hasAnyEntries = computed(() => allNav().pinned.length > 0 || allNav().categories.some((c) => c.entries.length > 0));
  const multiSource = computed(() => distinctNavSourceCount(allNav().categories) > 1);
  const geometry = computed(() => navGridGeometry(contentWidth(), GRID_GAP, MIN_TILE_WIDTH));

  const categoryPills = computed(() => {
    const pills: { id: string; label: string }[] = [{ id: "__all__", label: t("info.nav.allCategories") }];
    for (const g of allNav().categories) {
      pills.push({ id: g.id, label: categoryLabel(g) });
    }
    return pills;
  });

  const hasFilteredResults = computed(
    () => filteredNav().pinned.length > 0 || filteredNav().categories.some((c) => c.entries.length > 0),
  );

  function categoryLabel(g: NavCategoryGroup): string {
    return g.id === "custom" ? t("info.nav.customCategory") : resolveLocalized(g.label, locale()) || g.id;
  }

  function sourceNameOf(entry: NavEntry): string | null {
    if (!multiSource()) return null;
    if (entry.is_custom) return t("info.nav.customCategory");
    return resolveLocalized(entry.source_name, locale()).trim() || null;
  }

  /** Height of the pinned block for `count` tiles (header, rows, trailing section gap). */
  function pinnedBlockHeight(count: number): number {
    if (count === 0) return 0;
    const rows = Math.ceil(count / geometry().cols);
    return SECTION_HEADER + rows * NAV_TILE_HEIGHT + (rows - 1) * GRID_GAP + SECTION_GAP;
  }

  function handleTogglePin(entry: NavEntry) {
    const before = pinnedBlockHeight(filteredNav().pinned.length);
    const res = entry.is_pinned ? preview.infoUnpinNav(entry.id) : preview.infoPinNav(entry.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.nav.pin") });
      return;
    }
    bumpInfoRevision();
    reloadNav();
    // The pinned block above grew or shrank: shift the scroll by the same amount in this turn so
    // the entry under the pointer stays put (`9a-polish.md` B-6).
    const delta = pinnedBlockHeight(filteredNav().pinned.length) - before;
    if (delta !== 0 && scrollY() > 0) {
      scrollRef?.scrollTo({ y: Math.max(0, scrollY() + delta), animated: false });
    }
  }

  function handleDeleteCustom(entry: NavEntry) {
    const res = preview.infoRemoveCustomNav(entry.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("common.delete") });
      return;
    }
    bumpInfoRevision();
  }

  const clearFilters = () => {
    query.set("");
    selectedCategory.set("__all__");
  };
  const modalOpen = () => props.addLinkOpen || editingEntry() !== undefined;
  const closeModal = () => {
    editingEntry.set(undefined);
    props.onCloseAddLink();
  };

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} testID="info-nav-view">
      <If
        when={hasAnyEntries()}
        else={
          <EmptyState
            icon="compass"
            title={t("info.nav.empty.title")}
            hint={t("info.nav.empty.desc")}
            action={
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                <Btn testID="info-nav-empty-cta" variant="primary" label={t("info.nav.empty.cta")} onPress={props.onBrowsePacks} />
                <Btn testID="info-nav-empty-add-link" variant="ghost" label={t("info.nav.empty.addLink")} onPress={props.onOpenAddLink} />
              </View>
            }
          />
        }
      >
        {/* One fixed-height utility row: search + horizontally scrolling category chips (P-5). */}
        <View
          class="border-border"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE[12],
            paddingLeft: GUTTER,
            height: TOOLBAR,
            borderBottomWidth: 1,
            flexShrink: 0,
          }}
        >
          <View
            captureKeys={["escape"]}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query()) query.set("");
            }}
            class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
            style={{
              width: 220,
              height: CONTROL.md,
              borderRadius: RADIUS.sm,
              paddingLeft: SPACE[8],
              paddingRight: SPACE[4],
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE[6],
              flexShrink: 0,
            }}
          >
            <Icon name="search" size="sm" tone="muted-foreground" />
            <Input
              testID="info-nav-search"
              value={query()}
              placeholder={t("info.nav.searchPlaceholder")}
              onChange={(e) => query.set(e.value)}
              class="bg-transparent text-foreground placeholder:text-muted-foreground"
              style={{ flex: 1, height: CONTROL.sm, fontSize: FONT_SIZE.body }}
            />
            <View style={{ width: CONTROL.sm, opacity: query().length > 0 ? 1 : 0 }}>
              <IconBtn size="sm" icon="x" tone="muted-foreground" disabled={query().length === 0} onPress={() => query.set("")} />
            </View>
          </View>

          <Scroll horizontal scrollbar={false} style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], paddingRight: GUTTER }}>
              <Each of={categoryPills()} key={(p) => p.id}>
                {(p) => (
                  <Chip
                    testID={`info-nav-cat-${p().id}`}
                    label={p().label}
                    maxWidth={180}
                    tooltip={p().label.length > 14 ? tip(p().label) : undefined}
                    active={selectedCategory() === p().id}
                    onPress={() => selectedCategory.set(p().id)}
                  />
                )}
              </Each>
            </View>
          </Scroll>
        </View>

        <If
          when={hasFilteredResults()}
          else={
            <FilterEmpty
              message={t("info.nav.emptyFiltered")}
              onClear={query().trim() || selectedCategory() !== "__all__" ? clearFilters : undefined}
            />
          }
        >
          <Scroll
            ref={(r: ScrollRef) => (scrollRef = r)}
            onScroll={(e) => scrollY.set(e.offset.y)}
            style={{ flex: 1 }}
          >
            <View
              onLayout={(e) => {
                const w = Math.floor(e.bounds.size.width) - 2 * (GUTTER - TILE_PAD);
                if (w !== contentWidth()) contentWidth.set(w);
              }}
              style={{ paddingHorizontal: GUTTER - TILE_PAD, paddingTop: SPACE[20], paddingBottom: SPACE[32], gap: SECTION_GAP }}
            >
              <If when={filteredNav().pinned.length > 0}>
                <View testID="info-nav-pinned-section" style={{ gap: SPACE[8] }}>
                  <SectionHeader label={t("info.nav.pinnedSection")} count={filteredNav().pinned.length} />
                  <NavGrid
                    entries={filteredNav().pinned}
                    tileWidth={geometry().tileWidth}
                    keyPrefix="pin:"
                    sourceName={sourceNameOf}
                    onTogglePin={handleTogglePin}
                    onEdit={(entry) => editingEntry.set(entry)}
                    onDelete={handleDeleteCustom}
                  />
                </View>
              </If>

              <Each of={filteredNav().categories} key={(g) => g.id}>
                {(g) => (
                  <View testID={`info-nav-group-${g().id}`} style={{ gap: SPACE[8] }}>
                    <SectionHeader label={categoryLabel(g())} count={g().entries.length} />
                    <If
                      when={g().layout === "table"}
                      else={
                        <NavGrid
                          entries={g().entries}
                          tileWidth={geometry().tileWidth}
                          keyPrefix=""
                          sourceName={sourceNameOf}
                          onTogglePin={handleTogglePin}
                          onEdit={(entry) => editingEntry.set(entry)}
                          onDelete={handleDeleteCustom}
                        />
                      }
                    >
                      <NavTableSection
                        group={g()}
                        onTogglePin={handleTogglePin}
                        onEdit={(entry) => editingEntry.set(entry)}
                        onDelete={handleDeleteCustom}
                      />
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
      </If>

      <CustomLinkModal open={modalOpen()} editing={editingEntry()} onClose={closeModal} onSaved={() => bumpInfoRevision()} />
    </View>
  );
}
