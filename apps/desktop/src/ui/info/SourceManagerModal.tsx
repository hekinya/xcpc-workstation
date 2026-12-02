// Source Manager Modal for Info Hub (`docs/specs/info/hub.md` §8.4).
// Manages native RSS/Atom/JSON Feed & Nav manifest sources, OPML import/export,
// and installed `info_source` plugin sources. No bordered sub-cards inside modal.

import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { locale, t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, FOCUS_RING, IconBtn, Segmented, tip, TruncText } from "../kit";
import { DialogHeader, Modal } from "../Modal";
import { preview } from "../store";
import { showToast } from "../Toast";
import {
  colorTransition,
  CONTROL,
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  RADIUS,
  SPACE,
} from "../tokens";
import {
  formatRelativeTime,
  formatTtlMinutes,
  isNativeSource,
  parseInfoReport,
} from "./infoLogic";
import type { InfoSource, OpmlImportReport, SourceKind } from "./types";

type ManagerTab = "native" | "plugins";
type AddMode = "feed" | "nav";

function kindLabel(kind: SourceKind): string {
  switch (kind) {
    case "feed_url":
      return t("info.sources.kind.feed_url");
    case "nav_url":
      return t("info.sources.kind.nav_url");
    case "declarative_feed":
      return t("info.sources.kind.declarative_feed");
    case "plugin_feed":
      return t("info.sources.kind.plugin_feed");
    case "plugin_nav":
      return t("info.sources.kind.plugin_nav");
  }
}

export function SourceManagerModal(props: {
  open: boolean;
  onClose: () => void;
  sources: InfoSource[];
  onChanged: () => void;
  onGoToTools: () => void;
}) {
  const activeTab = signal<ManagerTab>("native");
  const addMode = signal<AddMode>("feed");
  const urlInput = signal("");
  const nameInput = signal("");
  const ttlMinutesInput = signal("30");
  const formError = signal<string | undefined>(undefined);
  const busyId = signal<string | undefined>(undefined);
  const editingId = signal<string | undefined>(undefined);
  const editName = signal("");
  const editTtlMinutes = signal("30");

  effect(() => {
    if (!props.open) {
      formError.set(undefined);
      editingId.set(undefined);
    }
  });

  const nativeSources = computed(() => props.sources.filter(isNativeSource));
  const pluginSources = computed(() => props.sources.filter((s) => !isNativeSource(s)));

  function handleAddNative() {
    const rawUrl = urlInput().trim();
    if (!rawUrl) {
      formError.set(t("info.nav.modal.urlInvalid"));
      return;
    }
    const mins = Number.parseInt(ttlMinutesInput().trim(), 10);
    const ttlSeconds = Number.isFinite(mins) && mins > 0 ? mins * 60 : null;
    const name = nameInput().trim() || null;
    formError.set(undefined);

    const res =
      addMode() === "feed"
        ? preview.infoAddFeedSource(rawUrl, name, ttlSeconds)
        : preview.infoAddNavSource(rawUrl, name, ttlSeconds);

    if (!res.ok) {
      formError.set(res.error ?? t("info.sources.title"));
      return;
    }
    urlInput.set("");
    nameInput.set("");
    props.onChanged();
    const added = parseInfoReport<InfoSource | null>(res, null);
    if (added?.id) {
      void preview.infoSyncAsync(added.id, true).then(() => props.onChanged());
    }
  }

  function handleToggleEnabled(src: InfoSource, next: boolean) {
    const res = preview.infoUpdateSource(src.id, null, null, next);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.sources.title") });
      return;
    }
    props.onChanged();
  }

  function startEdit(src: InfoSource) {
    editingId.set(src.id);
    editName.set(src.name);
    editTtlMinutes.set(String(Math.max(1, Math.round(src.ttl_seconds / 60))));
  }

  function saveEdit(src: InfoSource) {
    const nextName = editName().trim() || null;
    const mins = Number.parseInt(editTtlMinutes().trim(), 10);
    const nextTtl = Number.isFinite(mins) && mins > 0 ? mins * 60 : null;
    const res = preview.infoUpdateSource(src.id, nextName, nextTtl, null);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.sources.editSource") });
      return;
    }
    editingId.set(undefined);
    props.onChanged();
  }

  function handleRemove(src: InfoSource) {
    const res = preview.infoRemoveSource(src.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("common.delete") });
      return;
    }
    if (editingId() === src.id) editingId.set(undefined);
    props.onChanged();
  }

  async function handleSyncOne(src: InfoSource) {
    if (busyId()) return;
    busyId.set(src.id);
    try {
      const res = await preview.infoSyncAsync(src.id, true);
      if (!res.ok) {
        showToast({ tone: "issues", text: res.error ?? t("info.sources.syncNow") });
      }
      props.onChanged();
    } finally {
      busyId.set(undefined);
    }
  }

  async function handleImportOpml() {
    const res = await preview.infoImportOpmlDialog({
      title: t("info.sources.dialog.importOpmlTitle"),
      buttonLabel: t("info.sources.dialog.importOpmlButton"),
      filterLabel: t("info.sources.dialog.importOpmlFilter"),
    });
    if (!res.ok) {
      if (res.code !== "cancelled") {
        showToast({ tone: "issues", text: res.error ?? t("info.sources.importOpml") });
      }
      return;
    }
    const report = parseInfoReport<OpmlImportReport | null>(res, null);
    const addedCount = report?.added?.length ?? 0;
    const skipped = report?.skipped_duplicates ?? 0;
    showToast({
      tone: "success",
      text:
        skipped > 0
          ? t("info.sources.opmlImportedWithSkipped", { added: addedCount, skipped })
          : t("info.sources.opmlImported", { added: addedCount }),
    });
    props.onChanged();
    if (addedCount > 0) {
      void preview.infoSyncAsync(null, false).then(() => props.onChanged());
    }
  }

  async function handleExportOpml() {
    const res = await preview.infoExportOpmlDialog("XCPC Workstation Feeds", "xcpc-feeds.opml", {
      title: t("info.sources.dialog.exportOpmlTitle"),
      buttonLabel: t("info.sources.dialog.exportOpmlButton"),
      filterLabel: t("info.sources.dialog.exportOpmlFilter"),
    });
    if (!res.ok) {
      if (res.code !== "cancelled") {
        showToast({ tone: "issues", text: res.error ?? t("info.sources.exportOpml") });
      }
      return;
    }
    showToast({ tone: "success", text: t("info.sources.opmlExported") });
  }

  function renderSourceRow(src: InfoSource, isNative: boolean) {
    const isEditing = () => editingId() === src.id;
    const isSyncing = () => busyId() === src.id;
    const syncText = () =>
      src.last_synced_at
        ? t("info.sources.lastSynced", { time: formatRelativeTime(src.last_synced_at, locale()) })
        : t("info.sources.neverSynced");

    return (
      <View
        testID={`info-source-row-${src.id}`}
        class="border-border"
        style={{
          paddingVertical: SPACE[12],
          borderBottomWidth: 1,
          gap: SPACE[8],
        }}
      >
        <If
          when={isEditing()}
          else={
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
              <View style={{ flex: 1, minWidth: 0, gap: SPACE[4] }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                  <TruncText
                    style={{
                      fontSize: FONT_SIZE.body,
                      lineHeight: LINE_HEIGHT.body,
                      fontWeight: FONT_WEIGHT.semibold,
                      flexShrink: 1,
                    }}
                    class={src.enabled ? "text-foreground" : "text-muted-foreground"}
                  >
                    {src.name}
                  </TruncText>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.micro,
                      lineHeight: LINE_HEIGHT.micro,
                      flexShrink: 0,
                    }}
                    class="text-muted-foreground"
                  >
                    {kindLabel(src.kind)}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
                  {src.url && (
                    <TruncText
                      style={{
                        fontSize: FONT_SIZE.caption,
                        lineHeight: LINE_HEIGHT.caption,
                        flexShrink: 1,
                      }}
                      class="text-muted-foreground"
                    >
                      {src.url}
                    </TruncText>
                  )}
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.caption,
                      fontVariant: ["tabular-nums"],
                      flexShrink: 0,
                    }}
                    class="text-muted-foreground"
                  >
                    {syncText()}
                  </Text>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.caption,
                      fontVariant: ["tabular-nums"],
                      flexShrink: 0,
                    }}
                    class="text-muted-foreground"
                  >
                    {formatTtlMinutes(src.ttl_seconds, locale())}
                  </Text>
                </View>
                {src.last_error && (
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.caption,
                    }}
                    class="text-destructive"
                  >
                    {src.last_error}
                  </Text>
                )}
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
                <IconBtn
                  testID={`info-source-sync-${src.id}`}
                  icon="refreshCw"
                  tone="secondary-foreground"
                  disabled={!src.enabled || isSyncing()}
                  tooltip={tip(t("info.sources.syncNow"))}
                  onPress={() => void handleSyncOne(src)}
                />
                {isNative && (
                  <IconBtn
                    testID={`info-source-edit-${src.id}`}
                    icon="pencil"
                    tone="secondary-foreground"
                    tooltip={tip(t("info.sources.editSource"))}
                    onPress={() => startEdit(src)}
                  />
                )}
                {isNative && (
                  <IconBtn
                    testID={`info-source-remove-${src.id}`}
                    icon="trash"
                    tone="muted-foreground"
                    tooltip={tip(t("common.delete"))}
                    onPress={() => handleRemove(src)}
                  />
                )}
                <Switch
                  testID={`info-source-toggle-${src.id}`}
                  checked={src.enabled}
                  onChange={(e) => handleToggleEnabled(src, e.checked)}
                  trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                  thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
                />
              </View>
            </View>
          }
        >
          <View style={{ gap: SPACE[8] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  flex: 1,
                  height: CONTROL.md,
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[8],
                  justifyContent: "center",
                }}
              >
                <Input
                  testID={`info-source-edit-name-${src.id}`}
                  value={editName()}
                  placeholder={t("info.sources.namePlaceholder")}
                  onChange={(e) => editName.set(e.value)}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  width: 84,
                  height: CONTROL.md,
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[8],
                  justifyContent: "center",
                }}
              >
                <Input
                  testID={`info-source-edit-ttl-${src.id}`}
                  value={editTtlMinutes()}
                  placeholder="30"
                  onChange={(e) => editTtlMinutes.set(e.value)}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
              <Btn
                testID={`info-source-save-${src.id}`}
                size="sm"
                variant="primary"
                label={t("info.action.save")}
                onPress={() => saveEdit(src)}
              />
              <Btn
                size="sm"
                variant="ghost"
                label={t("common.cancel")}
                onPress={() => editingId.set(undefined)}
              />
            </View>
          </View>
        </If>
      </View>
    );
  }

  return (
    <Modal open={props.open} onClose={props.onClose} width={600} testID="info-source-manager-modal">
      <View style={{ padding: SPACE[20], gap: SPACE[16], maxHeight: 620 }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: SPACE[12] }}>
          <View style={{ flex: 1 }}>
            <DialogHeader
              icon="slidersHorizontal"
              title={t("info.sources.title")}
              description={t("info.sources.desc")}
            />
          </View>
          <IconBtn icon="x" tone="muted-foreground" onPress={props.onClose} />
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
          <Segmented
            size="sm"
            autoWidth
            items={[
              { value: "native" as const, label: t("info.sources.tab.native"), testID: "info-sources-tab-native" },
              { value: "plugins" as const, label: t("info.sources.tab.plugins"), testID: "info-sources-tab-plugins" },
            ]}
            value={activeTab()}
            onChange={(v) => activeTab.set(v)}
          />
          <If when={activeTab() === "native"}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Btn
                testID="info-sources-import-opml"
                size="sm"
                variant="outline"
                icon="upload"
                label={t("info.sources.importOpml")}
                onPress={() => void handleImportOpml()}
              />
              <Btn
                testID="info-sources-export-opml"
                size="sm"
                variant="outline"
                icon="download"
                label={t("info.sources.exportOpml")}
                onPress={() => void handleExportOpml()}
              />
            </View>
          </If>
        </View>

        <If when={activeTab() === "native"}>
          <View style={{ gap: SPACE[12] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
              <Segmented
                size="sm"
                autoWidth
                items={[
                  { value: "feed" as const, label: t("info.sources.addFeed"), testID: "info-add-mode-feed" },
                  { value: "nav" as const, label: t("info.sources.addNav"), testID: "info-add-mode-nav" },
                ]}
                value={addMode()}
                onChange={(v) => {
                  addMode.set(v);
                  formError.set(undefined);
                }}
              />
            </View>

            <View style={{ gap: SPACE[8] }}>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  height: CONTROL.md,
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[8],
                  justifyContent: "center",
                  ...colorTransition(),
                }}
              >
                <Input
                  testID="info-source-url-input"
                  value={urlInput()}
                  placeholder={
                    addMode() === "feed"
                      ? t("info.sources.feedUrlPlaceholder")
                      : t("info.sources.navUrlPlaceholder")
                  }
                  onChange={(e) => {
                    urlInput.set(e.value);
                    if (formError()) formError.set(undefined);
                  }}
                  onSubmit={handleAddNative}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{
                    flex: 1,
                    height: CONTROL.md,
                    borderRadius: RADIUS.sm,
                    paddingHorizontal: SPACE[8],
                    justifyContent: "center",
                    ...colorTransition(),
                  }}
                >
                  <Input
                    testID="info-source-name-input"
                    value={nameInput()}
                    placeholder={t("info.sources.namePlaceholder")}
                    onChange={(e) => nameInput.set(e.value)}
                    onSubmit={handleAddNative}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                </View>
                <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
                  {t("info.sources.ttlLabel")}
                </Text>
                <View
                  class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                  style={{
                    width: 64,
                    height: CONTROL.md,
                    borderRadius: RADIUS.sm,
                    paddingHorizontal: SPACE[8],
                    justifyContent: "center",
                  }}
                >
                  <Input
                    testID="info-source-ttl-input"
                    value={ttlMinutesInput()}
                    placeholder="30"
                    onChange={(e) => ttlMinutesInput.set(e.value)}
                    onSubmit={handleAddNative}
                    class="bg-transparent text-foreground placeholder:text-muted-foreground"
                    style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                  />
                </View>
                <Btn
                  testID="info-source-add-submit"
                  size="sm"
                  variant="primary"
                  icon="plus"
                  label={t("common.create")}
                  onPress={handleAddNative}
                />
              </View>
              {formError() && (
                <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-destructive">
                  {formError()}
                </Text>
              )}
            </View>

            <View class="border-border" style={{ borderTopWidth: 1, maxHeight: 280 }}>
              <If
                when={nativeSources().length > 0}
                else={
                  <View style={{ paddingVertical: SPACE[24], alignItems: "center" }}>
                    <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
                      {t("info.sources.emptyNative")}
                    </Text>
                  </View>
                }
              >
                <Scroll style={{ maxHeight: 280 }}>
                  <Each of={nativeSources()} key={(s) => s.id}>
                    {(s) => renderSourceRow(s(), true)}
                  </Each>
                </Scroll>
              </If>
            </View>
          </View>
        </If>

        <If when={activeTab() === "plugins"}>
          <View style={{ gap: SPACE[12] }}>
            <View class="border-border" style={{ borderTopWidth: 1, maxHeight: 320 }}>
              <If
                when={pluginSources().length > 0}
                else={
                  <View style={{ paddingVertical: SPACE[24], alignItems: "center", gap: SPACE[12] }}>
                    <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
                      {t("info.sources.emptyPlugins")}
                    </Text>
                  </View>
                }
              >
                <Scroll style={{ maxHeight: 320 }}>
                  <Each of={pluginSources()} key={(s) => s.id}>
                    {(s) => renderSourceRow(s(), false)}
                  </Each>
                </Scroll>
              </If>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Btn
                testID="info-sources-go-tools"
                size="sm"
                variant="outline"
                icon="wrench"
                label={t("info.sources.goToTools")}
                onPress={() => {
                  props.onClose();
                  props.onGoToTools();
                }}
              />
              <Btn size="sm" variant="ghost" label={t("common.close")} onPress={props.onClose} />
            </View>
          </View>
        </If>
      </View>
    </Modal>
  );
}
