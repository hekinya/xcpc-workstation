// Resource Navigation View for Info Hub (`docs/specs/info/hub.md` §8.3).
// Single scrollable inset panel (no outer card borders): instant client-side search + category pills,
// pinned section (24px gap + single divider when non-empty), grid (`layout = "grid"`) and compact
// table (`layout = "table"`) sections, one-click copyable values with zero-layout-shift transient
// confirmation, inline detail expansion, hover Pin + custom Edit/Delete.

import { Clipboard, computed, effect, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { locale, resolveLocalized, t } from "../i18n";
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
  colorTransition,
  CONTROL,
  FONT_SIZE,
  FONT_WEIGHT,
  GUTTER,
  LINE_HEIGHT,
  RADIUS,
  SPACE,
  TYPE,
} from "../tokens";
import {
  extractUrlHost,
  hasNavDetailContent,
  isSafeExternalUrl,
  matchesNavQuery,
  parseInfoReport,
  resolveNavTableColumns,
  validateCustomNavForm,
  type NavTableColumns,
} from "./infoLogic";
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

/** Inline detail panel shown when expanding a directory table row or grid tile. */
function NavDetailPanel(props: {
  entry: NavEntry;
  labels?: NavTableColumns["labels"];
  compact?: boolean;
}) {
  const loc = () => locale();
  const desc = () => resolveLocalized(props.entry.description, loc()).trim();
  const meta = () => resolveLocalized(props.entry.meta, loc()).trim();
  const note = () => resolveLocalized(props.entry.note, loc()).trim();
  const detail = () => resolveLocalized(props.entry.detail, loc()).trim();
  const copyLabel = () =>
    resolveLocalized(props.entry.copy_label, loc()).trim() || props.labels?.copy || "";
  const metaLabel = () => props.labels?.meta || (loc() === "zh-CN" ? "归属" : "Affiliation");
  const noteLabel = () => props.labels?.note || (loc() === "zh-CN" ? "备注" : "Note");
  const hasUrl = () => isSafeExternalUrl(props.entry.url);
  const copyValue = () => props.entry.copy_value?.trim() || "";

  return (
    <View
      testID={`info-nav-detail-${props.entry.id}`}
      class="bg-muted/30 border-border/70"
      style={{
        paddingHorizontal: props.compact ? SPACE[12] : SPACE[16],
        paddingVertical: props.compact ? SPACE[8] : SPACE[12],
        gap: SPACE[8],
        borderTopWidth: 1,
        borderRadius: props.compact ? RADIUS.sm : 0,
      }}
    >
      {desc() ? (
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            lineHeight: LINE_HEIGHT.caption,
          }}
          class="text-foreground"
        >
          {desc()}
        </Text>
      ) : null}

      {(meta() || note()) ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[16] }}>
          {meta() ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Text
                style={{
                  fontSize: FONT_SIZE.micro,
                  lineHeight: LINE_HEIGHT.micro,
                  fontWeight: FONT_WEIGHT.semibold,
                }}
                class="text-muted-foreground"
              >
                {metaLabel()}
              </Text>
              <Text
                style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
                class="text-secondary-foreground"
              >
                {meta()}
              </Text>
            </View>
          ) : null}
          {note() ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Text
                style={{
                  fontSize: FONT_SIZE.micro,
                  lineHeight: LINE_HEIGHT.micro,
                  fontWeight: FONT_WEIGHT.semibold,
                }}
                class="text-muted-foreground"
              >
                {noteLabel()}
              </Text>
              <Text
                style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
                class="text-secondary-foreground"
              >
                {note()}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {detail() ? (
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            lineHeight: LINE_HEIGHT.body,
          }}
          class="text-secondary-foreground"
        >
          {detail()}
        </Text>
      ) : null}

      {props.entry.tags.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
          <Each of={props.entry.tags} key={(tag) => tag}>
            {(tag) => (
              <View
                class="bg-card border border-border/70"
                style={{
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[6],
                  paddingVertical: SPACE[2],
                }}
              >
                <Text
                  style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro }}
                  class="text-muted-foreground"
                >
                  {`#${tag()}`}
                </Text>
              </View>
            )}
          </Each>
        </View>
      ) : null}

      {(copyValue() || hasUrl()) ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[8], marginTop: SPACE[2] }}>
          {copyValue() ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              {copyLabel() ? (
                <Text
                  style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro }}
                  class="text-muted-foreground"
                >
                  {copyLabel()}
                </Text>
              ) : null}
              <CopyPill
                testID={`info-nav-detail-copy-${props.entry.id}`}
                value={copyValue()}
                label={copyLabel() || undefined}
                compact
              />
            </View>
          ) : null}
          {hasUrl() ? (
            <Btn
              testID={`info-nav-detail-open-${props.entry.id}`}
              size="sm"
              variant="outline"
              icon="externalLink"
              label={t("info.action.openInBrowser")}
              onPress={() => openExternalSafe(props.entry.url)}
            />
          ) : null}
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

export function NavTile(props: {
  entry: NavEntry;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const hovered = signal(false);
  const expanded = signal(false);
  const tileCopied = createTransientFlag(1600);
  const loc = () => locale();
  const desc = () => resolveLocalized(props.entry.description, loc());
  const meta = () => resolveLocalized(props.entry.meta, loc()).trim();
  const detailText = () => resolveLocalized(props.entry.detail, loc()).trim();
  const noteText = () => resolveLocalized(props.entry.note, loc()).trim();
  const copyValue = () => props.entry.copy_value?.trim() || "";
  const copyLabel = () => resolveLocalized(props.entry.copy_label, loc()).trim();
  const hasUrl = () => isSafeExternalUrl(props.entry.url);
  const hasExpandableDetail = () => detailText().length > 0 || noteText().length > 0;
  const sourceCaption = () => {
    const parts: string[] = [];
    if (meta()) parts.push(meta());
    const origin = props.entry.source_name || (props.entry.url ? extractUrlHost(props.entry.url) : "");
    if (origin && origin !== meta()) parts.push(origin);
    return parts.join(" · ");
  };

  function handleTilePress() {
    if (hasUrl()) {
      openExternalSafe(props.entry.url);
    } else if (copyValue()) {
      copyTextToClipboard(copyValue(), () => tileCopied.trigger());
    } else if (hasExpandableDetail()) {
      expanded.set(!expanded());
    }
  }

  return (
    <View
      testID={`info-nav-tile-${props.entry.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={handleTilePress}
      class={`hover:bg-muted/80 active:bg-accent/60 ${FOCUS_RING}`}
      style={{
        flexBasis: "31%",
        minWidth: 230,
        maxWidth: 420,
        flexGrow: 1,
        borderRadius: RADIUS.md,
        padding: SPACE[12],
        gap: SPACE[6],
        ...colorTransition(),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
        <TruncText
          style={{
            flex: 1,
            fontSize: FONT_SIZE.body,
            lineHeight: LINE_HEIGHT.body,
            fontWeight: FONT_WEIGHT.semibold,
          }}
          class="text-foreground"
        >
          {props.entry.title}
        </TruncText>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: SPACE[2],
            opacity: hovered() || props.entry.is_pinned || expanded() ? 1 : 0,
            flexShrink: 0,
          }}
        >
          {hasExpandableDetail() && (
            <IconBtn
              testID={`info-nav-expand-${props.entry.id}`}
              icon={expanded() ? "chevronDown" : "chevronRight"}
              tone="muted-foreground"
              tooltip={tip(expanded() ? t("info.nav.collapseDetail") : t("info.nav.expandDetail"))}
              onPress={() => expanded.set(!expanded())}
            />
          )}
          <IconBtn
            testID={`info-nav-pin-${props.entry.id}`}
            icon={props.entry.is_pinned ? "pinOff" : "pin"}
            tone={props.entry.is_pinned ? "primary" : "muted-foreground"}
            tooltip={tip(props.entry.is_pinned ? t("info.nav.unpin") : t("info.nav.pin"))}
            onPress={() => props.onTogglePin(props.entry)}
          />
          {props.entry.is_custom && hovered() && (
            <IconBtn
              testID={`info-nav-edit-${props.entry.id}`}
              icon="pencil"
              tone="muted-foreground"
              tooltip={tip(t("common.edit"))}
              onPress={() => props.onEdit(props.entry)}
            />
          )}
          {props.entry.is_custom && hovered() && (
            <IconBtn
              testID={`info-nav-delete-${props.entry.id}`}
              icon="trash"
              tone="muted-foreground"
              tooltip={tip(t("common.delete"))}
              onPress={() => props.onDelete(props.entry)}
            />
          )}
        </View>
      </View>

      {desc() ? (
        <TruncText
          style={{
            fontSize: FONT_SIZE.caption,
            lineHeight: LINE_HEIGHT.caption,
          }}
          class="text-secondary-foreground"
        >
          {desc()}
        </TruncText>
      ) : null}

      {copyValue() ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
          <CopyPill
            testID={`info-nav-copy-${props.entry.id}`}
            value={copyValue()}
            label={copyLabel() || undefined}
            compact
          />
          {tileCopied.active() && !hasUrl() ? (
            <Text
              style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro }}
              class="text-primary"
            >
              {t("info.nav.copied")}
            </Text>
          ) : null}
        </View>
      ) : null}

      {(sourceCaption() || hasUrl()) ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], marginTop: SPACE[2] }}>
          {sourceCaption() ? (
            <TruncText
              style={{
                fontSize: FONT_SIZE.micro,
                lineHeight: LINE_HEIGHT.micro,
                flexShrink: 1,
              }}
              class="text-muted-foreground"
            >
              {sourceCaption()}
            </TruncText>
          ) : null}
          {hasUrl() && <Icon name="externalLink" size="sm" tone="muted-foreground" />}
        </View>
      ) : null}

      {expanded() && (
        <View style={{ marginTop: SPACE[4] }}>
          <NavDetailPanel entry={props.entry} compact />
        </View>
      )}
    </View>
  );
}

function NavTableRow(props: {
  entry: NavEntry;
  columns: NavTableColumns;
  isFirst: boolean;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const hovered = signal(false);
  const expanded = signal(false);
  const loc = () => locale();
  const copyValue = () => props.entry.copy_value?.trim() || "";
  const copyLabel = () =>
    resolveLocalized(props.entry.copy_label, loc()).trim() || props.columns.labels.copy;
  const meta = () => resolveLocalized(props.entry.meta, loc()).trim();
  const desc = () => resolveLocalized(props.entry.description, loc()).trim();
  const note = () => resolveLocalized(props.entry.note, loc()).trim();
  const hasUrl = () => isSafeExternalUrl(props.entry.url);
  const canExpand = () => hasNavDetailContent(props.entry, loc()) || Boolean(copyValue()) || hasUrl();

  function toggleExpand() {
    if (!canExpand()) return;
    expanded.set(!expanded());
  }

  return (
    <View
      testID={`info-nav-row-wrap-${props.entry.id}`}
      class="border-border/70"
      style={{
        borderTopWidth: props.isFirst ? 0 : 1,
      }}
    >
      <View
        testID={`info-nav-row-${props.entry.id}`}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onPress={toggleExpand}
        class={`${expanded() ? "bg-muted/40" : "hover:bg-muted/50"} ${FOCUS_RING}`}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 38,
          paddingHorizontal: SPACE[12],
          paddingVertical: SPACE[6],
          gap: SPACE[12],
          ...colorTransition(),
        }}
      >
        <View style={{ width: 18, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <Icon
            name={expanded() ? "chevronDown" : "chevronRight"}
            size="sm"
            tone="muted-foreground"
          />
        </View>

        <View style={{ flex: 2, minWidth: 140 }}>
          <TruncText
            style={{
              fontSize: FONT_SIZE.body,
              lineHeight: LINE_HEIGHT.body,
              fontWeight: FONT_WEIGHT.semibold,
            }}
            class="text-foreground"
          >
            {props.entry.title}
          </TruncText>
        </View>

        {props.columns.showCopy && (
          <View style={{ flex: 1.4, minWidth: 130, justifyContent: "center" }}>
            {copyValue() ? (
              <CopyPill
                testID={`info-nav-copy-${props.entry.id}`}
                value={copyValue()}
                label={copyLabel()}
                compact
              />
            ) : (
              <Text style={{ fontSize: FONT_SIZE.caption }} class="text-muted-foreground">
                —
              </Text>
            )}
          </View>
        )}

        {props.columns.showMeta && (
          <View style={{ flex: 1.2, minWidth: 110 }}>
            <TruncText
              style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
              class={meta() ? "text-secondary-foreground" : "text-muted-foreground"}
            >
              {meta() || "—"}
            </TruncText>
          </View>
        )}

        {props.columns.showDescription && (
          <View style={{ flex: 2.2, minWidth: 160 }}>
            <TruncText
              style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
              class={desc() ? "text-secondary-foreground" : "text-muted-foreground"}
            >
              {desc() || "—"}
            </TruncText>
          </View>
        )}

        {props.columns.showNote && (
          <View style={{ flex: 1.4, minWidth: 110 }}>
            <TruncText
              style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
              class={note() ? "text-muted-foreground" : "text-muted-foreground/60"}
            >
              {note() || "—"}
            </TruncText>
          </View>
        )}

        <View
          style={{
            width: 84,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: SPACE[2],
            flexShrink: 0,
          }}
        >
          {hasUrl() && (
            <IconBtn
              testID={`info-nav-open-${props.entry.id}`}
              icon="externalLink"
              tone="muted-foreground"
              tooltip={tip(t("info.action.openInBrowser"))}
              onPress={() => openExternalSafe(props.entry.url)}
            />
          )}
          <View style={{ opacity: hovered() || props.entry.is_pinned ? 1 : 0, flexDirection: "row", gap: SPACE[2] }}>
            <IconBtn
              testID={`info-nav-pin-${props.entry.id}`}
              icon={props.entry.is_pinned ? "pinOff" : "pin"}
              tone={props.entry.is_pinned ? "primary" : "muted-foreground"}
              tooltip={tip(props.entry.is_pinned ? t("info.nav.unpin") : t("info.nav.pin"))}
              onPress={() => props.onTogglePin(props.entry)}
            />
            {props.entry.is_custom && hovered() && (
              <IconBtn
                testID={`info-nav-edit-${props.entry.id}`}
                icon="pencil"
                tone="muted-foreground"
                tooltip={tip(t("common.edit"))}
                onPress={() => props.onEdit(props.entry)}
              />
            )}
            {props.entry.is_custom && hovered() && (
              <IconBtn
                testID={`info-nav-delete-${props.entry.id}`}
                icon="trash"
                tone="muted-foreground"
                tooltip={tip(t("common.delete"))}
                onPress={() => props.onDelete(props.entry)}
              />
            )}
          </View>
        </View>
      </View>

      {expanded() && (
        <NavDetailPanel entry={props.entry} labels={props.columns.labels} />
      )}
    </View>
  );
}

export function NavTableSection(props: {
  group: NavCategoryGroup;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const columns = computed(() => resolveNavTableColumns(props.group, locale()));

  return (
    <View
      testID={`info-nav-table-${props.group.id}`}
      class="border border-border bg-card/40"
      style={{
        borderRadius: RADIUS.md,
        overflow: "hidden",
      }}
    >
      {/* Table column headers */}
      <View
        testID={`info-nav-table-header-${props.group.id}`}
        class="bg-muted/40 border-border"
        style={{
          flexDirection: "row",
          alignItems: "center",
          height: CONTROL.md,
          paddingHorizontal: SPACE[12],
          gap: SPACE[12],
          borderBottomWidth: 1,
        }}
      >
        <View style={{ width: 18, flexShrink: 0 }} />
        <View style={{ flex: 2, minWidth: 140 }}>
          <Text
            style={{
              fontSize: FONT_SIZE.micro,
              lineHeight: LINE_HEIGHT.micro,
              fontWeight: FONT_WEIGHT.semibold,
            }}
            class="text-muted-foreground"
          >
            {columns().labels.name}
          </Text>
        </View>
        {columns().showCopy && (
          <View testID={`info-nav-col-copy-${props.group.id}`} style={{ flex: 1.4, minWidth: 130 }}>
            <Text
              style={{
                fontSize: FONT_SIZE.micro,
                lineHeight: LINE_HEIGHT.micro,
                fontWeight: FONT_WEIGHT.semibold,
              }}
              class="text-muted-foreground"
            >
              {columns().labels.copy}
            </Text>
          </View>
        )}
        {columns().showMeta && (
          <View testID={`info-nav-col-meta-${props.group.id}`} style={{ flex: 1.2, minWidth: 110 }}>
            <Text
              style={{
                fontSize: FONT_SIZE.micro,
                lineHeight: LINE_HEIGHT.micro,
                fontWeight: FONT_WEIGHT.semibold,
              }}
              class="text-muted-foreground"
            >
              {columns().labels.meta}
            </Text>
          </View>
        )}
        {columns().showDescription && (
          <View testID={`info-nav-col-desc-${props.group.id}`} style={{ flex: 2.2, minWidth: 160 }}>
            <Text
              style={{
                fontSize: FONT_SIZE.micro,
                lineHeight: LINE_HEIGHT.micro,
                fontWeight: FONT_WEIGHT.semibold,
              }}
              class="text-muted-foreground"
            >
              {columns().labels.description}
            </Text>
          </View>
        )}
        {columns().showNote && (
          <View testID={`info-nav-col-note-${props.group.id}`} style={{ flex: 1.4, minWidth: 110 }}>
            <Text
              style={{
                fontSize: FONT_SIZE.micro,
                lineHeight: LINE_HEIGHT.micro,
                fontWeight: FONT_WEIGHT.semibold,
              }}
              class="text-muted-foreground"
            >
              {columns().labels.note}
            </Text>
          </View>
        )}
        <View style={{ width: 84, flexShrink: 0 }} />
      </View>

      {/* Table rows */}
      <Each of={props.group.entries} key={(e) => e.id}>
        {(e, idx) => (
          <NavTableRow
            entry={e()}
            columns={columns()}
            isFirst={idx() === 0}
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
  onOpenSourceManager: () => void;
  onBrowsePlugins: () => void;
}) {
  const query = signal("");
  const selectedCategory = signal<string>("__all__");
  const allNav = signal<NavListResult>(EMPTY_NAV);
  const editingEntry = signal<NavEntry | undefined>(undefined);

  function reloadNav() {
    const full = parseInfoReport<NavListResult>(preview.infoListNav(null, null, false), EMPTY_NAV);
    allNav.set(full);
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

    const pinned = full.pinned.filter(
      (e) => (cat === "__all__" || e.category === cat) && matchesNavQuery(e, q, loc),
    );
    const categories = full.categories
      .filter((g) => cat === "__all__" || g.id === cat)
      .map((g) => ({
        ...g,
        entries: g.entries.filter((e) => matchesNavQuery(e, q, loc)),
      }))
      .filter((g) => g.entries.length > 0);
    return { pinned, categories };
  });

  const hasAnyEntries = computed(
    () => allNav().pinned.length > 0 || allNav().categories.some((c) => c.entries.length > 0),
  );

  const categoryPills = computed(() => {
    const groups = allNav().categories;
    const pills: { id: string; label: string }[] = [
      { id: "__all__", label: t("info.nav.allCategories") },
    ];
    for (const g of groups) {
      const label =
        g.id === "custom" ? t("info.nav.customCategory") : resolveLocalized(g.label, locale()) || g.id;
      pills.push({ id: g.id, label });
    }
    return pills;
  });

  const hasFilteredResults = computed(
    () => filteredNav().pinned.length > 0 || filteredNav().categories.some((c) => c.entries.length > 0),
  );

  function handleTogglePin(entry: NavEntry) {
    const res = entry.is_pinned ? preview.infoUnpinNav(entry.id) : preview.infoPinNav(entry.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.nav.pin") });
      return;
    }
    bumpInfoRevision();
  }

  function handleDeleteCustom(entry: NavEntry) {
    const res = preview.infoRemoveCustomNav(entry.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("common.delete") });
      return;
    }
    bumpInfoRevision();
  }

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
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap", justifyContent: "center" }}>
                <Btn
                  testID="info-nav-empty-cta"
                  variant="primary"
                  icon="plus"
                  label={t("info.nav.empty.cta")}
                  onPress={props.onOpenSourceManager}
                />
                <Btn
                  testID="info-nav-empty-add-link"
                  variant="outline"
                  icon="globe"
                  label={t("info.action.addLink")}
                  onPress={props.onOpenAddLink}
                />
                <Btn
                  testID="info-nav-empty-browse-plugins"
                  variant="ghost"
                  icon="wrench"
                  label={t("info.action.browsePlugins")}
                  onPress={props.onBrowsePlugins}
                />
              </View>
            }
          />
        }
      >
        {/* Top utility row: search + category pills */}
        <View
          class="border-border"
          style={{
            flexDirection: "row",
            alignItems: "center",
            flexWrap: "wrap",
            gap: SPACE[12],
            paddingHorizontal: GUTTER,
            paddingVertical: SPACE[12],
            borderBottomWidth: 1,
            flexShrink: 0,
          }}
        >
          <View
            class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
            style={{
              width: 260,
              height: CONTROL.md,
              borderRadius: RADIUS.sm,
              paddingLeft: SPACE[8],
              paddingRight: SPACE[6],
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
            {query().length > 0 && (
              <IconBtn icon="x" tone="muted-foreground" onPress={() => query.set("")} />
            )}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[6], flex: 1 }}>
            <Each of={categoryPills()} key={(p) => p.id}>
              {(p) => (
                <Chip
                  testID={`info-nav-cat-${p().id}`}
                  label={p().label}
                  active={selectedCategory() === p().id}
                  onPress={() => selectedCategory.set(p().id)}
                />
              )}
            </Each>
          </View>
        </View>

        <If
          when={hasFilteredResults()}
          else={
            <FilterEmpty
              message={t("info.nav.emptyFiltered")}
              onClear={
                query().trim() || selectedCategory() !== "__all__"
                  ? () => {
                      query.set("");
                      selectedCategory.set("__all__");
                    }
                  : undefined
              }
            />
          }
        >
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: GUTTER, paddingVertical: SPACE[20], gap: SPACE[24] }}>
              {/* Pinned section: 24px gap + single divider below when non-empty */}
              <If when={filteredNav().pinned.length > 0}>
                <View testID="info-nav-pinned-section" style={{ gap: SPACE[12] }}>
                  <Text style={TYPE.strong} class="text-foreground">
                    {t("info.nav.pinnedSection")}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[8] }}>
                    <Each of={filteredNav().pinned} key={(e) => `pin:${e.id}`}>
                      {(e) => (
                        <NavTile
                          entry={e()}
                          onTogglePin={handleTogglePin}
                          onEdit={(entry) => editingEntry.set(entry)}
                          onDelete={handleDeleteCustom}
                        />
                      )}
                    </Each>
                  </View>
                  <View class="bg-border" style={{ height: 1, marginTop: SPACE[24] }} />
                </View>
              </If>

              {/* Categorized sections: grid or compact table per category.layout */}
              <Each of={filteredNav().categories} key={(g) => g.id}>
                {(g) => {
                  const groupLabel = () =>
                    g().id === "custom"
                      ? t("info.nav.customCategory")
                      : resolveLocalized(g().label, locale()) || g().id;
                  return (
                    <View testID={`info-nav-group-${g().id}`} style={{ gap: SPACE[12] }}>
                      <Text style={TYPE.strong} class="text-foreground">
                        {groupLabel()}
                      </Text>
                      <If
                        when={g().layout === "table"}
                        else={
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[8] }}>
                            <Each of={g().entries} key={(e) => e.id}>
                              {(e) => (
                                <NavTile
                                  entry={e()}
                                  onTogglePin={handleTogglePin}
                                  onEdit={(entry) => editingEntry.set(entry)}
                                  onDelete={handleDeleteCustom}
                                />
                              )}
                            </Each>
                          </View>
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
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </If>
      </If>

      <CustomLinkModal
        open={modalOpen()}
        editing={editingEntry()}
        onClose={closeModal}
        onSaved={() => bumpInfoRevision()}
      />
    </View>
  );
}
