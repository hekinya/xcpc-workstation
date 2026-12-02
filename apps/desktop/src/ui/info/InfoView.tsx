// Info Hub top-level space (`docs/specs/info/hub.md` §8.1).
// Top toolbar with `动态 | 导航` segmented control and view-specific actions
// (`刷新` with transient feedback, `添加链接` on Nav, `管理源`), plus silent background
// refresh on enter with zero flash.

import { computed, effect, signal, View } from "nsh";
import { t } from "../i18n";
import { Btn, createTransientFlag, Segmented, tip } from "../kit";
import { Spacer, Toolbar } from "../layout";
import {
  bumpInfoRevision,
  goSpace,
  infoRevision,
  infoSourceManagerOpen,
  infoSubTab,
  infoSyncTrigger,
  preview,
} from "../store";
import { showToast } from "../Toast";
import { FeedView } from "./FeedView";
import { hasRefreshableNavSources, parseInfoReport } from "./infoLogic";
import { NavView } from "./NavView";
import { SourceManagerModal } from "./SourceManagerModal";
import type { InfoSource, OpmlImportReport, SyncResult } from "./types";

export function InfoView(props: { active: boolean }) {
  const sources = signal<InfoSource[]>([]);
  const syncing = signal(false);
  const addLinkOpen = signal(false);
  const refreshedFlag = createTransientFlag(1600);
  let silentSyncedOnce = false;
  let lastHandledSyncTrigger = infoSyncTrigger();

  function loadSources() {
    const res = preview.infoListSources(null, false);
    sources.set(parseInfoReport<InfoSource[]>(res, []));
  }

  async function runSync(force: boolean, silent: boolean) {
    if (syncing()) return;
    if (!silent) syncing.set(true);
    try {
      const res = await preview.infoSyncAsync(null, force);
      if (res.ok) {
        const results = parseInfoReport<SyncResult[]>(res, []);
        const changed = results.some((r) => r.status === "updated" || r.items_upserted > 0);
        if (changed || !silent) {
          bumpInfoRevision();
        }
        if (!silent) refreshedFlag.trigger();
      } else if (!silent) {
        showToast({ tone: "issues", text: res.error ?? t("info.action.refresh") });
      }
    } finally {
      if (!silent) syncing.set(false);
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
    bumpInfoRevision();
    if (addedCount > 0) {
      void runSync(false, true);
    }
  }

  // Reload source list whenever active or revision bumps.
  effect(() => {
    if (!props.active) return;
    void infoRevision();
    loadSources();
  });

  // Silent background refresh on first enter (zero flash, reads local cache immediately).
  effect(() => {
    if (!props.active) return;
    if (!silentSyncedOnce) {
      silentSyncedOnce = true;
      void runSync(false, true);
    }
  });

  // Handle explicit sync triggers from Command Palette (`Cmd+K` -> "刷新信息源").
  effect(() => {
    const trig = infoSyncTrigger();
    if (trig !== lastHandledSyncTrigger) {
      lastHandledSyncTrigger = trig;
      void runSync(true, false);
    }
  });

  const showNavRefresh = computed(() => hasRefreshableNavSources(sources()));
  const refreshLabel = () => {
    if (syncing()) return t("info.action.refreshing");
    if (refreshedFlag.active()) return t("info.action.refreshed");
    return t("info.action.refresh");
  };

  return (
    <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }} class="bg-card" testID="info-view">
      <Toolbar testID="info-toolbar">
        <Segmented
          autoWidth
          items={[
            { value: "feed" as const, label: t("info.tab.feed"), testID: "info-tab-feed" },
            { value: "nav" as const, label: t("info.tab.nav"), testID: "info-tab-nav" },
          ]}
          value={infoSubTab()}
          onChange={(v) => infoSubTab.set(v)}
        />
        <Spacer />
        <If when={infoSubTab() === "nav"}>
          <Btn
            testID="info-toolbar-add-link"
            size="sm"
            variant="outline"
            icon="plus"
            label={t("info.action.addLink")}
            onPress={() => addLinkOpen.set(true)}
          />
        </If>
        <If when={infoSubTab() === "feed" || showNavRefresh()}>
          <Btn
            testID="info-toolbar-refresh"
            size="sm"
            variant="ghost"
            icon={refreshedFlag.active() ? "check" : "refreshCw"}
            label={refreshLabel()}
            disabled={syncing()}
            tooltip={tip(t("info.action.refresh"), infoSubTab() === "feed" ? "r" : undefined)}
            onPress={() => void runSync(true, false)}
          />
        </If>
        <Btn
          testID="info-toolbar-manage-sources"
          size="sm"
          variant="outline"
          icon="slidersHorizontal"
          label={t("info.action.manageSources")}
          onPress={() => infoSourceManagerOpen.set(true)}
        />
      </Toolbar>

      <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
        <If when={infoSubTab() === "feed"}>
          <FeedView
            active={props.active && infoSubTab() === "feed"}
            sources={sources()}
            onOpenSourceManager={() => infoSourceManagerOpen.set(true)}
            onImportOpml={() => void handleImportOpml()}
            onBrowsePlugins={() => goSpace("tools")}
            onRefresh={() => void runSync(true, false)}
          />
        </If>
        <If when={infoSubTab() === "nav"}>
          <NavView
            active={props.active && infoSubTab() === "nav"}
            sources={sources()}
            addLinkOpen={addLinkOpen()}
            onCloseAddLink={() => addLinkOpen.set(false)}
            onOpenAddLink={() => addLinkOpen.set(true)}
            onOpenSourceManager={() => infoSourceManagerOpen.set(true)}
            onBrowsePlugins={() => goSpace("tools")}
          />
        </If>
      </View>

      <SourceManagerModal
        open={infoSourceManagerOpen()}
        onClose={() => infoSourceManagerOpen.set(false)}
        sources={sources()}
        onChanged={() => {
          loadSources();
          bumpInfoRevision();
        }}
        onGoToTools={() => goSpace("tools")}
      />
    </View>
  );
}
