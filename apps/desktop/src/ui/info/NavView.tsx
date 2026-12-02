// Resource Navigation View for Info Hub (`docs/specs/info/hub.md` §8.3).
// Single scrollable inset panel (no outer card borders): instant search + category pills,
// pinned section (24px gap + single divider when non-empty), 2-3 column borderless flat grid,
// hover Pin + custom Edit/Delete, click opens in system browser.

import { computed, effect, openUrl, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { locale, resolveLocalized, t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, Chip, FieldLabel, FOCUS_RING, IconBtn, tip, TruncText } from "../kit";
import { EmptyState, FilterEmpty } from "../layout";
import { DialogHeader, Modal } from "../Modal";
import { bumpInfoRevision, infoRevision, preview } from "../store";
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
import { extractUrlHost, isSafeExternalUrl, parseInfoReport } from "./infoLogic";
import type { InfoSource, NavEntry, NavListResult } from "./types";

const EMPTY_NAV: NavListResult = { pinned: [], categories: [] };

function openExternalSafe(url: string) {
  if (!isSafeExternalUrl(url)) return;
  void openUrl(url).catch(() => {});
}

function CustomLinkModal(props: {
  open: boolean;
  editing?: NavEntry;
  onClose: () => void;
  onSaved: () => void;
}) {
  const titleVal = signal("");
  const urlVal = signal("");
  const categoryVal = signal("");
  const descVal = signal("");
  const tagsVal = signal("");
  const errorMsg = signal<string | undefined>(undefined);

  effect(() => {
    if (!props.open) {
      errorMsg.set(undefined);
      return;
    }
    const ed = props.editing;
    if (ed) {
      titleVal.set(ed.title);
      urlVal.set(ed.url);
      categoryVal.set(ed.category === "custom" ? "" : ed.category);
      descVal.set(resolveLocalized(ed.description, locale()));
      tagsVal.set(ed.tags.join(", "));
    } else {
      titleVal.set("");
      urlVal.set("");
      categoryVal.set("");
      descVal.set("");
      tagsVal.set("");
    }
    errorMsg.set(undefined);
  });

  function submit() {
    const title = titleVal().trim();
    const url = urlVal().trim();
    if (!title) {
      errorMsg.set(t("info.nav.modal.titleRequired"));
      return;
    }
    if (!isSafeExternalUrl(url)) {
      errorMsg.set(t("info.nav.modal.urlInvalid"));
      return;
    }
    const category = categoryVal().trim() || "custom";
    const description = descVal().trim();
    const tags = tagsVal()
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const ed = props.editing;
    const res = ed
      ? preview.infoUpdateCustomNav(ed.id, title, url, category, description, tags)
      : preview.infoAddCustomNav(title, url, category, description || null, tags);

    if (!res.ok) {
      errorMsg.set(res.error ?? t("info.action.save"));
      return;
    }
    props.onSaved();
    props.onClose();
  }

  return (
    <Modal open={props.open} onClose={props.onClose} width={440} testID="info-custom-link-modal">
      <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
        <DialogHeader
          icon="globe"
          title={props.editing ? t("info.nav.modal.editTitle") : t("info.nav.modal.addTitle")}
        />
        <View style={{ gap: SPACE[12] }}>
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

          <View style={{ gap: SPACE[6] }}>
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

          {errorMsg() && (
            <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-destructive">
              {errorMsg()}
            </Text>
          )}
        </View>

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

function NavTile(props: {
  entry: NavEntry;
  onTogglePin: (entry: NavEntry) => void;
  onEdit: (entry: NavEntry) => void;
  onDelete: (entry: NavEntry) => void;
}) {
  const hovered = signal(false);
  const desc = () => resolveLocalized(props.entry.description, locale());
  const sourceCaption = () => props.entry.source_name || extractUrlHost(props.entry.url);

  return (
    <View
      testID={`info-nav-tile-${props.entry.id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={() => openExternalSafe(props.entry.url)}
      class={`hover:bg-muted/80 active:bg-accent/60 ${FOCUS_RING}`}
      style={{
        flexBasis: "31%",
        minWidth: 230,
        maxWidth: 420,
        flexGrow: 1,
        borderRadius: RADIUS.md,
        padding: SPACE[12],
        gap: SPACE[4],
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
            opacity: hovered() || props.entry.is_pinned ? 1 : 0,
            flexShrink: 0,
          }}
        >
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

      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], marginTop: SPACE[2] }}>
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
        <Icon name="externalLink" size="sm" tone="muted-foreground" />
      </View>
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
  const filteredNav = signal<NavListResult>(EMPTY_NAV);
  const editingEntry = signal<NavEntry | undefined>(undefined);

  function reloadNav() {
    const full = parseInfoReport<NavListResult>(preview.infoListNav(null, null, false), EMPTY_NAV);
    allNav.set(full);
    const cat = selectedCategory() === "__all__" ? null : selectedCategory();
    const q = query().trim() || null;
    if (!cat && !q) {
      filteredNav.set(full);
    } else {
      const filt = parseInfoReport<NavListResult>(preview.infoListNav(cat, q, false), EMPTY_NAV);
      filteredNav.set(filt);
    }
  }

  effect(() => {
    if (!props.active) return;
    void infoRevision();
    void props.sources.length;
    void selectedCategory();
    void query();
    reloadNav();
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
      const label = g.id === "custom" ? t("info.nav.customCategory") : resolveLocalized(g.label, locale()) || g.id;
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
              width: 240,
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

              {/* Categorized sections */}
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
