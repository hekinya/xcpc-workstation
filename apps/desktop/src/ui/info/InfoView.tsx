// Info Hub top-level space (`docs/specs/info/hub.md` §8.1, `9a-polish.md` P-2 / P-7).
// Top toolbar: `导航 | 动态` on the left; on the right one fixed set of slots shared by both
// views (refresh as an icon that spins in place, `添加` acting on the current view, `管理源`).
// Background refresh on enter is silent; a refresh the user asked for reports failures in one
// plain-language toast that opens the source manager.

import { computed, effect, signal, View } from "nsh";
import { t } from "../i18n";
import { Btn, createTransientFlag, DelayedSpinner, IconBtn, Segmented, tip } from "../kit";
import { CONTROL } from "../tokens";
import { Spacer, Toolbar } from "../layout";
import {
  bumpInfoRevision,
  openToolsCatalog,
  pluginsRevision,
  infoRevision,
  infoSourceManagerOpen,
  infoSubTab,
  infoSyncTrigger,
  preview,
} from "../store";
import { showToast } from "../Toast";
import { BoardView } from "./BoardView";
import { FeedView } from "./FeedView";
import { hasEnabledFeedSources, hasRefreshableBoardSources, hasRefreshableNavSources, parseInfoReport } from "./infoLogic";
import { NavView } from "./NavView";
import { SourceManagerModal, type AddMode } from "./SourceManagerModal";
import type { InfoSource, OpmlImportReport, SyncResult } from "./types";
import { wikiMountLocalDialog } from "./wikiBridge";
import { WikiView } from "./WikiView";

export function InfoView(props: { active: boolean }) {
  const sources = signal<InfoSource[]>([]);
  const syncing = signal(false);
  const addLinkOpen = signal(false);
  const managerMode = signal<AddMode>("nav");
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
        if (!silent) {
          const failed = results.filter((r) => r.status === "error").length;
          if (failed > 0) {
            loadSources();
            showToast({
              tone: "issues",
              text: t("info.sync.failedCount", { count: failed }),
              action: {
                label: t("info.sync.view"),
                run: () => openManager(infoSubTab() === "wiki" ? "nav" : (infoSubTab() as AddMode)),
              },
            });
          } else {
            refreshedFlag.trigger();
          }
        }
      } else if (!silent) {
        showToast({ tone: "issues", text: t("info.sync.failed") });
      }
    } finally {
      if (!silent) syncing.set(false);
    }
  }

  function openManager(mode: AddMode) {
    managerMode.set(mode);
    infoSourceManagerOpen.set(true);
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

  // Silent background refresh on first enter (zero flash, reads local cache immediately), and
  // again whenever plugins changed since (a newly trusted or enabled info source fills in by itself).
  let syncedPluginsRevision = -1;
  effect(() => {
    if (!props.active) return;
    const rev = pluginsRevision();
    if (!silentSyncedOnce || rev !== syncedPluginsRevision) {
      const pluginsChanged = silentSyncedOnce;
      silentSyncedOnce = true;
      syncedPluginsRevision = rev;
      void runSync(pluginsChanged, true);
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

  const canRefresh = computed(
    () =>
      hasEnabledFeedSources(sources()) ||
      hasRefreshableNavSources(sources()) ||
      hasRefreshableBoardSources(sources()),
  );

  return (
    <View style={{ flex: 1, flexDirection: "column", minHeight: 0 }} class="bg-card" testID="info-view">
      <Toolbar testID="info-toolbar">
        <Segmented
          autoWidth
          items={[
            { value: "nav" as const, label: t("info.tab.nav"), testID: "info-tab-nav" },
            { value: "feed" as const, label: t("info.tab.feed"), testID: "info-tab-feed" },
            { value: "board" as const, label: t("info.tab.board"), testID: "info-tab-board" },
            { value: "wiki" as const, label: t("info.tab.wiki"), testID: "info-tab-wiki" },
          ]}
          value={infoSubTab()}
          onChange={(v) => infoSubTab.set(v)}
        />
        <Spacer />
        <If when={infoSubTab() !== "wiki"}>
          {/* Refresh is leftmost so appearing never moves the other two. */}
          <If when={canRefresh()}>
            <View style={{ width: CONTROL.md, height: CONTROL.md, alignItems: "center", justifyContent: "center" }}>
              <If
                when={!syncing()}
                else={<DelayedSpinner active size={14} />}
              >
                <IconBtn
                  testID="info-toolbar-refresh"
                  icon={refreshedFlag.active() ? "check" : "refreshCw"}
                  tone={refreshedFlag.active() ? "primary" : "secondary-foreground"}
                  tooltip={tip(t("info.action.refresh"), infoSubTab() === "feed" ? "r" : undefined)}
                  onPress={() => void runSync(true, false)}
                />
              </If>
            </View>
          </If>
          <Btn
            testID="info-toolbar-add"
            variant="outline"
            icon="plus"
            label={t("info.action.add")}
            tooltip={tip(
              infoSubTab() === "feed"
                ? t("info.action.addFeed")
                : infoSubTab() === "board"
                  ? t("info.action.addBoardSource")
                  : t("info.action.addLink"),
            )}
            onPress={() =>
              infoSubTab() === "feed"
                ? openManager("feed")
                : infoSubTab() === "board"
                  ? openManager("board")
                  : addLinkOpen.set(true)
            }
          />
          <Btn
            testID="info-toolbar-manage-sources"
            variant="outline"
            icon="slidersHorizontal"
            label={t("info.action.manageSources")}
            onPress={() => openManager(infoSubTab() === "wiki" ? "nav" : (infoSubTab() as AddMode))}
          />
        </If>
        <If when={infoSubTab() === "wiki"}>
          <Btn
            testID="info-toolbar-wiki-mount"
            variant="outline"
            icon="folderPlus"
            label={t("info.wiki.mountLocal")}
            onPress={() => {
              void wikiMountLocalDialog().then((res) => {
                if (res.ok) {
                  bumpInfoRevision();
                  if (res.pack) {
                    showToast({ tone: "success", text: t("info.wiki.mounted", { name: res.pack.name }) });
                  }
                } else if (!res.cancelled && res.error) {
                  showToast({ tone: "issues", text: res.error });
                }
              });
            }}
          />
        </If>
      </Toolbar>

      <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
        <If when={infoSubTab() === "feed"}>
          <FeedView
            active={props.active && infoSubTab() === "feed"}
            sources={sources()}
            onOpenSourceManager={() => openManager("feed")}
            onImportOpml={() => void handleImportOpml()}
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
            onBrowsePacks={() => openToolsCatalog("info_source")}
          />
        </If>
        <If when={infoSubTab() === "board"}>
          <BoardView
            active={props.active && infoSubTab() === "board"}
            onOpenSourceManager={() => openManager("board")}
            onBrowsePacks={() => openToolsCatalog("info_source")}
          />
        </If>
        <If when={infoSubTab() === "wiki"}>
          <WikiView
            active={props.active && infoSubTab() === "wiki"}
            onBrowsePacks={() => openToolsCatalog("knowledge_pack")}
          />
        </If>
      </View>

      <SourceManagerModal
        open={infoSourceManagerOpen()}
        initialMode={managerMode()}
        onClose={() => infoSourceManagerOpen.set(false)}
        sources={sources()}
        onChanged={() => {
          loadSources();
          bumpInfoRevision();
        }}
        onGoToTools={() => openToolsCatalog("info_source")}
      />
    </View>
  );
}
