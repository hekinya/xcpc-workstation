// Pure Tools & Extensions space (`工具`): single entry point for all extensions (D-3).
// Left sidebar lists installed tools (hidden when 0 tools are installed); bottom "浏览扩展"
// opens the flat Extensions catalog directly in the main area (install / uninstall / repo sources).

import { batch, cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import type {
  PluginRepoConfigJs,
  PluginSummaryJs,
  RepoPluginEntryJs,
} from "xcpc-workstation/native";
import { t } from "./i18n";
import { Icon } from "./Icon";
import { Btn, FOCUS_RING, IconBtn, tip, TruncText } from "./kit";
import { GUTTER, PageLoading, Sidebar, SidebarAction, SidebarToggle, Spacer, Toolbar } from "./layout";
import { AppMenu, MoreTrigger, type MenuEntry } from "./Menu";
import { DialogHeader, Modal } from "./Modal";
import {
  CredentialRows,
  isOverridesBuiltin,
  isPendingTrust,
  PluginBadges,
  pluginDescription,
  type ExtendedPluginSummary,
} from "./OjAccountsCard";
import { PluginTrustModal } from "./PluginTrustModal";
import {
  activeToolId,
  activeToolMode,
  activeToolPayload,
  activeToolPluginId,
  cachedPluginsOverview,
  goInfoWiki,
  notifyPluginsChanged,
  pluginsRevision,
  preview,
  refreshPluginsOverview,
  setSidebarOpen,
  sidebarOpen,
  toolsCatalogCapability,
  toolsShowCatalog,
} from "./store";
import { MONO } from "./theme";
import { showToast } from "./Toast";
import { HeadlessToolRunner } from "./tools/HeadlessToolRunner";
import { formatPluginError } from "./tools/pluginErrors";
import { PluginWebView } from "./tools/PluginWebView";
import { parseJsonReport, type PluginToolGroup } from "./tools/types";
import { zhEn } from "./training/locale";
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "./tokens";

const DEFAULT_OFFICIAL_REPO_URL =
  "https://github.com/lihaoze123/xcpc-plugins/releases/download/official-latest/index.json";

interface CatalogEntryItem {
  repoUrl: string;
  repoName: string;
  entry: RepoPluginEntryJs;
}

interface RepoFetchError {
  repoUrl: string;
  repoLabel: string;
  message: string;
}

interface UnifiedExtensionRow {
  id: string;
  name: string;
  description: string;
  catalog?: CatalogEntryItem;
  installed?: ExtendedPluginSummary;
}

function isOfficialRepo(repo: PluginRepoConfigJs): boolean {
  const url = repo.url.trim();
  if (url === DEFAULT_OFFICIAL_REPO_URL) return true;
  if (url.includes("lihaoze123/xcpc-plugins")) return true;
  if ((repo.name ?? "").trim() === "XCPC Official Plugins") return true;
  return false;
}

function hasDistinctRepoName(repo: PluginRepoConfigJs): boolean {
  const name = (repo.name ?? "").trim();
  const url = repo.url.trim();
  return name.length > 0 && name !== url;
}

function deduplicateRepoErrors(errors: RepoFetchError[]): RepoFetchError[] {
  const seen = new Set<string>();
  const out: RepoFetchError[] = [];
  for (const err of errors) {
    const key = `${err.repoUrl.trim()}\0${err.message.trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(err);
  }
  return out;
}

function consumeInitialPayload(): unknown {
  const p = activeToolPayload();
  if (p !== undefined) {
    queueMicrotask(() => {
      if (activeToolPayload() === p) {
        activeToolPayload.set(undefined);
      }
    });
  }
  return p;
}

export function ToolsView(props: { active?: boolean }) {
  const toolGroups = computed<PluginToolGroup[]>(() => {
    void pluginsRevision();
    return parseJsonReport<PluginToolGroup[]>(preview.pluginListTools(), []);
  });

  const installedToolIds = computed<Set<string>>(
    () => new Set(toolGroups().map((g) => g.plugin_id)),
  );

  const selectedPluginId = signal<string>("");

  // Unmount idle WebView2 plugin surfaces 15s after leaving Tools to reclaim GPU/renderer RAM
  // while keeping quick tab-switching back to Tools instant (plugin state persists in xcpc.storage).
  const webviewAlive = signal<boolean>(props.active !== false);
  let webviewUnloadTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    clearTimeout(webviewUnloadTimer);
    webviewUnloadTimer = undefined;
    if (props.active !== false) {
      webviewAlive.set(true);
      return;
    }
    webviewUnloadTimer = setTimeout(() => {
      webviewUnloadTimer = undefined;
      webviewAlive.set(false);
      if (typeof preview.reclaimMemory === "function") {
        preview.reclaimMemory(false);
      }
    }, 15_000);
  });
  cleanup(() => clearTimeout(webviewUnloadTimer));

  // Sync external navigation requests (`openToolPlugin`) and keep selection valid when plugins change.
  effect(() => {
    const groups = toolGroups();
    const requested = activeToolPluginId();
    if (requested && groups.some((g) => g.plugin_id === requested)) {
      batch(() => {
        toolsShowCatalog.set(false);
        selectedPluginId.set(requested);
        activeToolPluginId.set(undefined);
        activeToolMode.set(undefined);
      });
      return;
    }

    if (groups.length === 0) {
      selectedPluginId.set("");
      return;
    }

    if (toolsShowCatalog()) {
      return;
    }

    const cur = selectedPluginId();
    if (!cur || !groups.some((g) => g.plugin_id === cur)) {
      const first = groups[0];
      selectedPluginId.set(first?.plugin_id ?? "");
    }
  });

  const showingCatalog = computed(() => toolGroups().length === 0 || toolsShowCatalog());

  const activeGroup = computed<PluginToolGroup | undefined>(() =>
    showingCatalog() ? undefined : toolGroups().find((g) => g.plugin_id === selectedPluginId()),
  );

  const graphEditorEnabled = computed(() =>
    toolGroups().some((g) => g.plugin_id === "graph-editor" && g.has_ui),
  );

  const selectPlugin = (group: PluginToolGroup) => {
    batch(() => {
      toolsShowCatalog.set(false);
      selectedPluginId.set(group.plugin_id);
      activeToolId.set(undefined);
      activeToolPayload.set(undefined);
    });
  };

  const openInstalledTool = (pluginId: string) => {
    batch(() => {
      toolsShowCatalog.set(false);
      selectedPluginId.set(pluginId);
      activeToolId.set(undefined);
      activeToolPayload.set(undefined);
    });
  };

  // ── Inline Extensions Catalog state (replaces PluginRepoBrowserModal + Settings -> Plugins) ──

  const repos = signal<PluginRepoConfigJs[]>([]);
  const fetchedRepoNames = signal<Record<string, string>>({});
  const installedPlugins = signal<ExtendedPluginSummary[]>([]);
  const catalogItems = signal<CatalogEntryItem[]>([]);
  const repoErrors = signal<RepoFetchError[]>([]);
  const loadingCatalog = signal(false);
  const busyStages = signal<Record<string, string>>({});
  const newRepoUrl = signal("");
  const showRepoMgr = signal(false);
  const pendingRemoveRepo = signal<PluginRepoConfigJs | undefined>(undefined);
  const pendingTrustPlugin = signal<ExtendedPluginSummary | undefined>(undefined);
  const pendingUninstall = signal<ExtendedPluginSummary | undefined>(undefined);

  const hasOfficialRepo = computed(() => repos().some(isOfficialRepo));
  const resolvedRepoName = (repo: PluginRepoConfigJs): string | undefined => {
    if (hasDistinctRepoName(repo)) return repo.name!.trim();
    const fetched = fetchedRepoNames()[repo.url.trim()];
    if (fetched && fetched !== repo.url.trim()) return fetched;
    return undefined;
  };
  const bannerErrors = computed(() => {
    const errs = repoErrors();
    if (!showRepoMgr()) return errs;
    const listedUrls = new Set(repos().map((r) => r.url));
    return errs.filter((e) => !e.repoUrl || !listedUrls.has(e.repoUrl));
  });

  const installedMap = computed<Record<string, ExtendedPluginSummary>>(() => {
    const map: Record<string, ExtendedPluginSummary> = {};
    for (const p of installedPlugins()) {
      map[p.id] = p;
    }
    return map;
  });

  // Single unified flat list of non-OJ extensions (repo entries + any locally installed extensions).
  const unifiedRows = computed<UnifiedExtensionRow[]>(() => {
    const map = installedMap();
    const seen = new Set<string>();
    const rows: UnifiedExtensionRow[] = [];

    for (const item of catalogItems()) {
      const id = item.entry.id;
      if (seen.has(id)) continue;
      seen.add(id);
      const inst = map[id];
      rows.push({
        id,
        name: inst?.name || item.entry.name,
        description: (inst ? pluginDescription(inst) : "") || item.entry.description || "",
        catalog: item,
        installed: inst,
      });
    }

    for (const inst of installedPlugins()) {
      if (inst.capabilities.includes("oj_source")) continue;
      if (seen.has(inst.id)) continue;
      seen.add(inst.id);
      rows.push({
        id: inst.id,
        name: inst.name,
        description: pluginDescription(inst),
        installed: inst,
      });
    }

    return rows;
  });

  // Rows shown: all extensions, or those with the capability the caller asked for (Info → `info_source`).
  const visibleRows = computed<UnifiedExtensionRow[]>(() => {
    const cap = toolsCatalogCapability();
    if (!cap) return unifiedRows();
    return unifiedRows().filter(
      (r) => (r.catalog?.entry.capabilities ?? []).includes(cap) || (r.installed?.capabilities ?? []).includes(cap),
    );
  });

  const setBusyStage = (id: string, stage: string | undefined) => {
    const next = { ...busyStages() };
    if (stage === undefined) delete next[id];
    else next[id] = stage;
    busyStages.set(next);
  };

  const syncInstalledFromOverview = (reload = false) => {
    const ov = refreshPluginsOverview(reload);
    repos.set(ov.repos ?? []);
    installedPlugins.set((ov.plugins ?? []) as ExtendedPluginSummary[]);
    if (reload) notifyPluginsChanged();
  };

  const loadCatalog = async () => {
    loadingCatalog.set(true);
    repoErrors.set([]);
    try {
      const overview = refreshPluginsOverview(false);
      const repoList = overview.repos ?? [];
      repos.set(repoList);
      installedPlugins.set((overview.plugins ?? []) as ExtendedPluginSummary[]);

      if (repoList.length === 0) {
        catalogItems.set([]);
        return;
      }

      if (typeof preview.fetchAllPluginRepoCatalogs === "function") {
        const catalog = await preview.fetchAllPluginRepoCatalogs();
        const collected: CatalogEntryItem[] = [];
        const namesPatch: Record<string, string> = { ...fetchedRepoNames() };
        for (const item of catalog.plugins ?? []) {
          if (item.repoName && item.repoName.trim() && item.repoName.trim() !== item.repoUrl.trim()) {
            namesPatch[item.repoUrl.trim()] = item.repoName.trim();
          }
          const caps = item.entry.capabilities ?? [];
          if (caps.includes("oj_source")) continue;
          collected.push({
            repoUrl: item.repoUrl,
            repoName: item.repoName || item.repoUrl,
            entry: item.entry,
          });
        }
        fetchedRepoNames.set(namesPatch);
        const errors: RepoFetchError[] = (catalog.errors ?? []).map((e) => ({
          repoUrl: e.repoUrl,
          repoLabel:
            e.repoName && e.repoName.trim() && e.repoName.trim() !== e.repoUrl.trim()
              ? e.repoName.trim()
              : e.repoUrl,
          message: formatPluginError(e.error, zhEn("无法连接仓库源", "Unable to reach repository")),
        }));
        if (!catalog.ok && catalog.error && errors.length === 0) {
          errors.push({
            repoUrl: "",
            repoLabel: zhEn("插件仓库", "Plugin repository"),
            message: formatPluginError(catalog.error),
          });
        }
        catalogItems.set(collected);
        repoErrors.set(deduplicateRepoErrors(errors));
        return;
      }

      if (typeof preview.fetchPluginRepoCatalog !== "function") {
        catalogItems.set([]);
        return;
      }

      const seen = new Set<string>();
      const collected: CatalogEntryItem[] = [];
      const errors: RepoFetchError[] = [];
      const namesPatch: Record<string, string> = { ...fetchedRepoNames() };

      for (const repo of repoList) {
        try {
          const res = await preview.fetchPluginRepoCatalog(repo.url);
          if (!res?.ok) {
            errors.push({
              repoUrl: repo.url,
              repoLabel: hasDistinctRepoName(repo) ? repo.name!.trim() : repo.url,
              message: formatPluginError(
                res?.error,
                zhEn("无法连接仓库源", "Unable to reach repository"),
              ),
            });
            continue;
          }
          if (res.name && res.name.trim() && res.name.trim() !== repo.url.trim()) {
            namesPatch[repo.url.trim()] = res.name.trim();
          }
          for (const entry of res.plugins ?? []) {
            if (seen.has(entry.id)) continue;
            const caps = entry.capabilities ?? [];
            if (caps.includes("oj_source")) continue;
            seen.add(entry.id);
            collected.push({
              repoUrl: repo.url,
              repoName: res.name || repo.name || repo.url,
              entry,
            });
          }
        } catch (err) {
          errors.push({
            repoUrl: repo.url,
            repoLabel: hasDistinctRepoName(repo) ? repo.name!.trim() : repo.url,
            message: formatPluginError(err instanceof Error ? err.message : String(err)),
          });
        }
      }
      fetchedRepoNames.set(namesPatch);
      catalogItems.set(collected);
      repoErrors.set(deduplicateRepoErrors(errors));
    } catch (err) {
      repoErrors.set([
        {
          repoUrl: "",
          repoLabel: zhEn("插件仓库", "Plugin repository"),
          message: formatPluginError(err instanceof Error ? err.message : String(err)),
        },
      ]);
    } finally {
      loadingCatalog.set(false);
    }
  };

  let catalogLoadedOnce = false;
  effect(() => {
    const rev = pluginsRevision();
    const visible = showingCatalog();
    if (!visible) return;
    // Always keep installed plugin statuses fresh on revision bumps.
    const ov = cachedPluginsOverview() ?? refreshPluginsOverview(false);
    repos.set(ov.repos ?? []);
    installedPlugins.set((ov.plugins ?? []) as ExtendedPluginSummary[]);
    if (!catalogLoadedOnce || (catalogItems().length === 0 && !loadingCatalog() && rev >= 0)) {
      catalogLoadedOnce = true;
      void loadCatalog();
    }
  });

  const handleInstallFromRepo = async (item: CatalogEntryItem) => {
    const id = item.entry.id;
    if (busyStages()[id]) return;
    // Stay in the catalog while installing so users can install multiple extensions in a row.
    toolsShowCatalog.set(true);
    setBusyStage(id, zhEn("下载中…", "Downloading…"));
    const stageTimer = setTimeout(() => {
      if (busyStages()[id]) {
        setBusyStage(id, t("tools.installing"));
      }
    }, 1400);
    try {
      const res = await preview.installPluginFromRepo(item.repoUrl, id);
      if (res.ok) {
        const nextOverview = res.overview ?? refreshPluginsOverview(true);
        cachedPluginsOverview.set(nextOverview);
        installedPlugins.set((nextOverview.plugins ?? []) as ExtendedPluginSummary[]);
        notifyPluginsChanged([id]);
        const installed = (nextOverview.plugins ?? []).find((p) => p.id === id) as
          | ExtendedPluginSummary
          | undefined;
        if (installed && isPendingTrust(installed)) {
          pendingTrustPlugin.set(installed);
        } else {
          showToast({ tone: "success", text: t("tools.installedToast", { name: item.entry.name }) });
        }
      } else {
        showToast({ tone: "issues", text: formatPluginError(res.error, t("tools.uiLoadFailed")) });
      }
    } catch (err) {
      showToast({
        tone: "issues",
        text: formatPluginError(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      clearTimeout(stageTimer);
      setBusyStage(id, undefined);
    }
  };

  const installFromDialog = async (kind: "dir" | "zip") => {
    try {
      const res = await preview.installPluginFromDialog(kind, {
        title: kind === "zip" ? t("settings.plugins.installZipTitle") : t("settings.plugins.installDirTitle"),
        buttonLabel: t("settings.plugins.install"),
        filterLabel: kind === "zip" ? t("settings.plugins.zipFilter") : null,
      });
      if (res.cancelled) return;
      if (res.ok) {
        const nextOverview = res.overview ?? refreshPluginsOverview(true);
        cachedPluginsOverview.set(nextOverview);
        installedPlugins.set((nextOverview.plugins ?? []) as ExtendedPluginSummary[]);
        notifyPluginsChanged(res.pluginId ? [res.pluginId] : []);

        const installed = res.pluginId
          ? ((nextOverview.plugins ?? []).find((p) => p.id === res.pluginId) as
              | ExtendedPluginSummary
              | undefined)
          : undefined;
        if (installed && isPendingTrust(installed)) {
          pendingTrustPlugin.set(installed);
          return;
        }
        showToast({
          tone: "success",
          text: t("settings.plugins.installSuccess", { id: res.pluginId ?? "" }),
        });
      } else if (res.error) {
        showToast({ tone: "issues", text: formatPluginError(res.error) });
      }
    } catch (err) {
      showToast({
        tone: "issues",
        text: formatPluginError(err instanceof Error ? err.message : String(err)),
      });
    }
  };

  const togglePluginEnabled = (plugin: ExtendedPluginSummary, next: boolean) => {
    const res = preview.setPluginEnabled(plugin.id, next);
    if (res.ok) {
      syncInstalledFromOverview(true);
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const exportBuiltin = (plugin: ExtendedPluginSummary) => {
    const res = preview.exportBuiltinPlugin(plugin.id);
    if (res.ok) {
      showToast({ tone: "success", text: t("settings.plugins.exported") });
      syncInstalledFromOverview(true);
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const executeUninstall = (plugin: ExtendedPluginSummary) => {
    const res = preview.uninstallPlugin(plugin.id);
    if (res.ok) {
      if (plugin.isLinked) {
        showToast({
          tone: "info",
          text: zhEn(`已取消开发链接「${plugin.name}」`, `Unlinked "${plugin.name}"`),
        });
      } else if (isOverridesBuiltin(plugin)) {
        showToast({
          tone: "success",
          text: zhEn(`已恢复内置版本「${plugin.name}」`, `Restored built-in "${plugin.name}"`),
        });
      } else {
        showToast({
          tone: "info",
          text: zhEn(`已卸载「${plugin.name}」`, `Uninstalled "${plugin.name}"`),
        });
      }
      syncInstalledFromOverview(true);
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const confirmTrustPlugin = (plugin: PluginSummaryJs) => {
    const res = preview.trustPlugin(plugin.id);
    pendingTrustPlugin.set(undefined);
    const next = refreshPluginsOverview(true);
    cachedPluginsOverview.set(next);
    installedPlugins.set((next.plugins ?? []) as ExtendedPluginSummary[]);
    notifyPluginsChanged([plugin.id]);
    if (res.ok) {
      showToast({
        tone: "success",
        text: zhEn(`已信任并启用「${plugin.name}」`, `Trusted and enabled "${plugin.name}"`),
      });
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const cancelTrustPlugin = () => {
    if (!pendingTrustPlugin()) return;
    pendingTrustPlugin.set(undefined);
    showToast({
      tone: "info",
      text: zhEn("扩展已安装，待确认信任后可用", "Extension installed; awaiting trust confirmation"),
    });
  };

  const handleAddRepo = async () => {
    const url = newRepoUrl().trim();
    if (!url) return;
    const res = preview.addPluginRepo(url);
    if (res.ok) {
      newRepoUrl.set("");
      showToast({ tone: "success", text: zhEn("已添加扩展仓库", "Repository added") });
      await loadCatalog();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const handleRestoreOfficialRepo = async () => {
    const res =
      typeof preview.restoreOfficialPluginRepo === "function"
        ? preview.restoreOfficialPluginRepo()
        : preview.addPluginRepo(DEFAULT_OFFICIAL_REPO_URL);
    if (res.ok) {
      showToast({ tone: "success", text: zhEn("已恢复官方扩展仓库", "Official repository restored") });
      await loadCatalog();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const executeRemoveRepo = async (repo: PluginRepoConfigJs) => {
    const res = preview.removePluginRepo(repo.url);
    if (res.ok) {
      showToast({ tone: "info", text: zhEn("已移除扩展仓库", "Repository removed") });
      await loadCatalog();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const rowMoreEntries = (inst: ExtendedPluginSummary): MenuEntry[] => {
    const items: MenuEntry[] = [];
    if (inst.origin === "builtin") {
      items.push({ id: "export", label: t("settings.plugins.exportLocalCopy"), icon: "copy" });
    }
    if (inst.isLinked) {
      items.push({ id: "unlink", label: zhEn("取消开发链接", "Unlink dev plugin"), icon: "x" });
    } else if (isOverridesBuiltin(inst)) {
      items.push({ id: "revert", label: zhEn("恢复内置版本", "Restore built-in"), icon: "rotateCcw" });
    } else if (inst.origin === "local") {
      items.push({
        id: "uninstall",
        label: zhEn("卸载", "Uninstall"),
        icon: "trash",
        destructive: true,
      });
    }
    return items;
  };

  const localInstallMenuEntries = (): MenuEntry[] => [
    { id: "dir", label: t("settings.plugins.installDir"), icon: "folderPlus" },
    { id: "zip", label: t("settings.plugins.installZip"), icon: "fileDown" },
    { separator: true, id: "sep-reload" },
    { id: "reload", label: t("settings.plugins.reloadLocal"), icon: "rotateCcw" },
  ];

  return (
    <View testID="tools-view" style={{ flex: 1, flexDirection: "row", minHeight: 0 }} class="bg-card">
      {/* Left sidebar: hidden completely when 0 tools are installed (D-3); shared `Sidebar` (G-3 / G-4) */}
      <If when={toolGroups().length > 0}>
          <Sidebar
            open={sidebarOpen("tools")}
            testID="tools-sidebar"
            footer={
              <SidebarAction
                testID="tools-browse-more"
                icon="package"
                label={t("tools.browseExtensions")}
                onPress={() => toolsShowCatalog.set(true)}
              />
            }
          >
            <Scroll style={{ flex: 1 }} contentStyle={{ padding: SPACE[8], gap: SPACE[4] }}>
              <Each of={toolGroups()} key={(g) => g.plugin_id}>
                {(group) => {
                  const isSelected = () =>
                    !showingCatalog() && selectedPluginId() === group().plugin_id;
                  return (
                    <View
                      testID={`tool-item-${group().plugin_id}`}
                      onPress={() => selectPlugin(group())}
                      class={
                        isSelected()
                          ? `bg-accent ${FOCUS_RING}`
                          : `hover:bg-muted/70 active:bg-accent/60 ${FOCUS_RING}`
                      }
                      style={{
                        paddingLeft: SPACE[12],
                        paddingRight: SPACE[12],
                        paddingTop: SPACE[8],
                        paddingBottom: SPACE[8],
                        borderRadius: RADIUS.sm,
                        gap: SPACE[2],
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                        <TruncText
                          style={{
                            fontSize: FONT_SIZE.body,
                            fontWeight: FONT_WEIGHT.semibold,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                            flexShrink: 1,
                          }}
                          class={isSelected() ? "text-foreground" : "text-secondary-foreground"}
                        >
                          {group().plugin_name}
                        </TruncText>
                        <If when={Boolean(group().is_linked)}>
                          <View
                            class="bg-muted border border-border"
                            style={{ paddingLeft: SPACE[4], paddingRight: SPACE[4], borderRadius: RADIUS.xs, flexShrink: 0 }}
                          >
                            <Text style={{ fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
                              {t("tools.devLink")}
                            </Text>
                          </View>
                        </If>
                      </View>
                      <If when={Boolean(group().plugin_description)}>
                        <TruncText
                          style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.caption, numberOfLines: 2, textOverflow: "ellipsis" }}
                          class="text-muted-foreground"
                        >
                          {group().plugin_description}
                        </TruncText>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </Scroll>
          </Sidebar>
      </If>

      {/* Main area: either Extensions Catalog or active Tool surface */}
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column" }}>
        <If
          when={activeGroup()}
          else={
            <View testID="tools-catalog-view" style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
              <Toolbar style={{ paddingLeft: toolGroups().length > 0 ? SPACE[12] : GUTTER, paddingRight: GUTTER }}>
                <If when={toolGroups().length > 0}>
                  <SidebarToggle
                    testID="tools-sidebar-toggle"
                    open={sidebarOpen("tools")}
                    onToggle={() => setSidebarOpen("tools", !sidebarOpen("tools"))}
                  />
                </If>
                <Text style={TYPE.strong} class="text-foreground">
                  {t("tools.catalogTitle")}
                </Text>
                <Spacer />
                <Btn
                  testID="repo-browser-toggle-sources"
                  variant={showRepoMgr() ? "primary" : "outline"}
                  size="sm"
                  label={zhEn(`仓库源 (${repos().length})`, `Sources (${repos().length})`)}
                  onPress={() => showRepoMgr.set(!showRepoMgr())}
                />
                <IconBtn
                  testID="repo-browser-refresh"
                  icon="rotateCcw"
                  size="sm"
                  disabled={loadingCatalog()}
                  tooltip={tip(zhEn("刷新目录", "Refresh catalog"))}
                  onPress={() => void loadCatalog()}
                />
                <AppMenu
                  align="end"
                  entries={localInstallMenuEntries()}
                  onSelect={(id) => {
                    if (id === "dir" || id === "zip") void installFromDialog(id);
                    else if (id === "reload") {
                      syncInstalledFromOverview(true);
                      void loadCatalog();
                    }
                  }}
                  trigger={<MoreTrigger testID="tools-install-local-menu" />}
                />
              </Toolbar>

              <Scroll
                smoothWheel
                style={{ flex: 1, minHeight: 0 }}
                contentStyle={{
                  alignItems: "center",
                  paddingTop: SPACE[20],
                  paddingBottom: SPACE[32],
                  paddingLeft: GUTTER,
                  paddingRight: GUTTER,
                }}
              >
                <View style={{ width: "100%", maxWidth: 720, gap: SPACE[16] }}>
                <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-secondary-foreground">
                  {t("tools.catalogDesc")}
                </Text>

                {/* Collapsible inline repository sources manager (no nested card frame) */}
                <If when={showRepoMgr()}>
                  <View
                    testID="repo-manager-panel"
                    class="border-t border-b border-border"
                    style={{ paddingTop: SPACE[12], paddingBottom: SPACE[12], gap: SPACE[12] }}
                  >
                    <View style={{ flexDirection: "row", gap: SPACE[8], alignItems: "center" }}>
                      <Input
                        testID="repo-url-input"
                        value={newRepoUrl()}
                        placeholder="https://.../index.json"
                        autoCapitalize="none"
                        autoCorrect={false}
                        onChange={(e) => newRepoUrl.set(e.value)}
                        onSubmit={() => void handleAddRepo()}
                        class="h-8 px-2.5 rounded-md border border-border bg-card text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-inset focus:ring-ring transition-colors"
                        style={{ flex: 1, fontFamily: MONO }}
                      />
                      <Btn
                        testID="repo-add-btn"
                        variant="outline"
                        size="sm"
                        label={zhEn("添加", "Add")}
                        disabled={!newRepoUrl().trim()}
                        onPress={() => void handleAddRepo()}
                      />
                    </View>

                    <If when={!hasOfficialRepo()}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE[8],
                        }}
                      >
                        <Text style={{ fontSize: FONT_SIZE.caption }} class="text-secondary-foreground">
                          {zhEn("官方扩展仓库未订阅", "Official extension repository is not subscribed")}
                        </Text>
                        <Btn
                          testID="repo-restore-official-btn"
                          variant="outline"
                          size="sm"
                          icon="rotateCcw"
                          label={zhEn("恢复官方仓库", "Restore official repo")}
                          onPress={() => void handleRestoreOfficialRepo()}
                        />
                      </View>
                    </If>

                    <If when={repos().length > 0}>
                      <View>
                        <Each of={repos()} key={(r) => r.url}>
                          {(repo, idx) => {
                            const displayName = () => resolvedRepoName(repo());
                            return (
                              <View
                                class="border-border"
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: SPACE[8],
                                  paddingTop: SPACE[8],
                                  paddingBottom: SPACE[8],
                                  borderTopWidth: idx() === 0 ? 0 : 1,
                                }}
                              >
                                <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
                                  <If
                                    when={Boolean(displayName())}
                                    else={
                                      <TruncText
                                        style={{ fontSize: FONT_SIZE.caption, fontFamily: MONO, numberOfLines: 1, textOverflow: "ellipsis" }}
                                        class="text-foreground"
                                      >
                                        {repo().url}
                                      </TruncText>
                                    }
                                  >
                                    <TruncText
                                      style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }}
                                      class="text-foreground"
                                    >
                                      {displayName()}
                                    </TruncText>
                                    <TruncText
                                      style={{ fontSize: FONT_SIZE.micro, fontFamily: MONO, numberOfLines: 1, textOverflow: "ellipsis" }}
                                      class="text-muted-foreground"
                                    >
                                      {repo().url}
                                    </TruncText>
                                  </If>
                                  <If
                                    when={
                                      repoErrors().find(
                                        (e) => e.repoUrl.trim() === repo().url.trim(),
                                      )?.message
                                    }
                                  >
                                    {(msg) => (
                                      <TruncText
                                        style={{ fontSize: FONT_SIZE.micro, numberOfLines: 2, textOverflow: "ellipsis" }}
                                        class="text-destructive"
                                      >
                                        {msg()}
                                      </TruncText>
                                    )}
                                  </If>
                                </View>
                                <Btn
                                  testID={`repo-remove-${repo().url}`}
                                  variant="ghost"
                                  size="sm"
                                  label={zhEn("移除", "Remove")}
                                  onPress={() => pendingRemoveRepo.set(repo())}
                                />
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </If>
                  </View>
                </If>

                {/* Inline per-repo fetch error notice */}
                <If when={!loadingCatalog() && bannerErrors().length > 0 && visibleRows().length > 0}>
                  <View
                    testID="repo-errors-banner"
                    class="bg-muted/50"
                    style={{ borderRadius: RADIUS.sm, padding: SPACE[12], gap: SPACE[4] }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                      <Icon name="triangleAlert" size="sm" tone="destructive" />
                      <Text style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                        {zhEn(
                          `有 ${bannerErrors().length} 个仓库拉取失败`,
                          `${bannerErrors().length} repository source(s) failed to load`,
                        )}
                      </Text>
                    </View>
                    <Each of={bannerErrors()} key={(e) => `${e.repoUrl}:${e.message}`}>
                      {(err) => (
                        <TruncText
                          style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption, numberOfLines: 2, textOverflow: "ellipsis" }}
                          class="text-secondary-foreground"
                        >
                          {err().repoLabel}：{err().message}
                        </TruncText>
                      )}
                    </Each>
                  </View>
                </If>

                <If when={loadingCatalog() && visibleRows().length === 0}>
                  <View style={{ minHeight: 240, alignItems: "center", justifyContent: "center" }}>
                    <PageLoading active={true} />
                  </View>
                </If>

                <If when={!loadingCatalog() && visibleRows().length === 0}>
                  <View style={{ minHeight: 240, alignItems: "center", justifyContent: "center", gap: SPACE[12], padding: SPACE[24] }}>
                    <Icon name="wrench" size="lg" tone="muted-foreground" />
                    <Text style={{ fontSize: FONT_SIZE.caption, textAlign: "center", maxWidth: 380, lineHeight: LINE_HEIGHT.body }} class="text-secondary-foreground">
                      {toolsCatalogCapability() !== null && unifiedRows().length > 0
                        ? toolsCatalogCapability() === "knowledge_pack"
                          ? zhEn("订阅的仓库里暂时没有知识包插件。", "No knowledge pack plugins in the subscribed repositories yet.")
                          : zhEn("订阅的仓库里暂时没有信息源插件。", "No info source plugins in the subscribed repositories yet.")
                        : repoErrors().length > 0
                        ? showRepoMgr()
                          ? zhEn(
                              "无法拉取扩展目录，请检查上方仓库源状态后重试。",
                              "Failed to load extension catalog. Check repository sources above and retry.",
                            )
                          : zhEn(
                              `无法拉取扩展目录：${repoErrors()[0]!.message}`,
                              `Failed to load extension catalog: ${repoErrors()[0]!.message}`,
                            )
                        : repos().length === 0
                          ? zhEn(
                              "当前没有已订阅的扩展仓库，可恢复官方仓库或添加自定义仓库。",
                              "No extension repositories subscribed. Restore the official repository or add a custom source.",
                            )
                          : zhEn(
                              "当前仓库中没有可安装的扩展，请稍后刷新重试。",
                              "No installable extensions found in the subscribed repositories.",
                            )}
                    </Text>
                    <If when={!hasOfficialRepo() && !showRepoMgr()}>
                      <Btn
                        testID="repo-empty-restore-official-btn"
                        variant="outline"
                        size="sm"
                        icon="rotateCcw"
                        label={zhEn("恢复官方仓库", "Restore official repo")}
                        onPress={() => void handleRestoreOfficialRepo()}
                      />
                    </If>
                  </View>
                </If>

                <If when={toolsCatalogCapability() !== null}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                    <Text style={TYPE.caption} class="text-secondary-foreground">
                      {toolsCatalogCapability() === "knowledge_pack"
                        ? zhEn("只显示知识包插件", "Showing knowledge pack plugins only")
                        : zhEn("只显示信息源插件", "Showing info source plugins only")}
                    </Text>
                    <Btn
                      testID="tools-catalog-clear-capability"
                      size="sm"
                      variant="ghost"
                      label={zhEn("显示全部", "Show all")}
                      onPress={() => toolsCatalogCapability.set(null)}
                    />
                  </View>
                </If>

                {/* Single flat group of extension rows — no bordered cards (D-3 & Bug #3) */}
                <If when={visibleRows().length > 0}>
                  <View>
                    <Each of={visibleRows()} key={(r) => r.id}>
                      {(row, idx) => {
                        const inst = () => row().installed;
                        const cat = () => row().catalog;
                        const isSameSource = () =>
                          Boolean(inst() && cat() && inst()!.sourceRepo === cat()!.repoUrl);
                        const isUpdate = () =>
                          Boolean(isSameSource() && inst()!.version !== cat()!.entry.version);
                        const stage = () => busyStages()[row().id];
                        const isOpenableTool = () => installedToolIds().has(row().id);
                        const entries = () => (inst() ? rowMoreEntries(inst()!) : []);

                        return (
                          <View
                            testID={`recommended-tool-${row().id}`}
                            class="border-border"
                            style={{
                              paddingTop: SPACE[12],
                              paddingBottom: SPACE[12],
                              gap: SPACE[8],
                              borderTopWidth: idx() === 0 ? 0 : 1,
                            }}
                          >
                            <View
                              style={{
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: SPACE[12],
                              }}
                            >
                              <View style={{ flex: 1, minWidth: 0, gap: SPACE[4] }}>
                                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[6] }}>
                                  <Text
                                    style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold }}
                                    class="text-foreground"
                                  >
                                    {row().name}
                                  </Text>
                                  <If when={Boolean(inst())}>
                                    <PluginBadges plugin={inst()!} />
                                  </If>
                                </View>
                                <If when={Boolean(row().description)}>
                                  <Text
                                    style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }}
                                    class="text-secondary-foreground"
                                  >
                                    {row().description}
                                  </Text>
                                </If>
                              </View>

                              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexShrink: 0 }}>
                                <If when={Boolean(inst()?.lastError)}>
                                  <View tooltip={tip(inst()!.lastError!)}>
                                    <Icon name="triangleAlert" size="sm" tone="destructive" />
                                  </View>
                                </If>

                                <If
                                  when={Boolean(inst())}
                                  else={
                                    <If when={Boolean(cat())}>
                                      <Btn
                                        testID={`install-recommended-${row().id}`}
                                        variant="outline"
                                        size="sm"
                                        disabled={Boolean(stage())}
                                        label={stage() ?? t("tools.install")}
                                        onPress={() => void handleInstallFromRepo(cat()!)}
                                        style={{ minWidth: 72 }}
                                      />
                                    </If>
                                  }
                                >
                                  <If when={isUpdate() && Boolean(cat())}>
                                    <Btn
                                      testID={`repo-update-${row().id}`}
                                      variant="outline"
                                      size="sm"
                                      disabled={Boolean(stage())}
                                      label={stage() ?? zhEn("更新", "Update")}
                                      onPress={() => void handleInstallFromRepo(cat()!)}
                                    />
                                  </If>
                                  <If
                                    when={isPendingTrust(inst()!)}
                                    else={
                                      <>
                                        <If when={isOpenableTool()}>
                                          <Btn
                                            testID={`open-recommended-${row().id}`}
                                            variant="outline"
                                            size="sm"
                                            label={zhEn("打开", "Open")}
                                            onPress={() => openInstalledTool(row().id)}
                                          />
                                        </If>
                                        <If when={Boolean(!isOpenableTool() && inst()?.enabled && inst()!.capabilities.includes("knowledge_pack"))}>
                                          <Btn
                                            testID={`open-wiki-${row().id}`}
                                            variant="outline"
                                            size="sm"
                                            label={zhEn("打开百科", "Open Wiki")}
                                            onPress={() => goInfoWiki({ pluginId: row().id })}
                                          />
                                        </If>
                                        <Switch
                                          checked={inst()!.enabled}
                                          onChange={(e) => togglePluginEnabled(inst()!, e.checked)}
                                          trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                                          thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
                                        />
                                      </>
                                    }
                                  >
                                    <Btn
                                      testID={`trust-recommended-${row().id}`}
                                      variant="outline"
                                      size="sm"
                                      label={zhEn("确认信任", "Trust")}
                                      onPress={() => pendingTrustPlugin.set(inst()!)}
                                    />
                                  </If>
                                  <If when={entries().length > 0}>
                                    <AppMenu
                                      align="end"
                                      entries={entries()}
                                      onSelect={(id) => {
                                        const target = inst()!;
                                        if (id === "export") exportBuiltin(target);
                                        else if (id === "unlink" || id === "revert") executeUninstall(target);
                                        else if (id === "uninstall") pendingUninstall.set(target);
                                      }}
                                      trigger={<MoreTrigger testID={`plugin-more-${row().id}`} />}
                                    />
                                  </If>
                                </If>
                              </View>
                            </View>

                            <If when={Boolean(inst() && inst()!.credentials.length > 0)}>
                              <CredentialRows
                                plugin={inst()!}
                                onReload={() => syncInstalledFromOverview(true)}
                              />
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
                </View>
              </Scroll>

              {/* Bottom 1px --border-subtle divider & breathing room (Bug #3: prevents sliced text) */}
              <View
                class="border-t border-border"
                style={{
                  flexShrink: 0,
                  paddingTop: SPACE[8],
                  paddingBottom: SPACE[8],
                  paddingLeft: GUTTER,
                  paddingRight: GUTTER,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <Text style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                  {zhEn(
                    `已订阅 ${repos().length} 个仓库源`,
                    `${repos().length} repository source(s) subscribed`,
                  )}
                </Text>
                <If when={toolGroups().length > 0}>
                  <Btn
                    variant="outline"
                    size="sm"
                    label={zhEn("返回工具", "Back to tools")}
                    onPress={() => toolsShowCatalog.set(false)}
                  />
                </If>
              </View>
            </View>
          }
        >
          {(group) => (
            <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
              {/* Every tool gets the host 52pt Toolbar so the sidebar toggle always sits at its left end (G-3). */}
              <Toolbar style={{ paddingLeft: SPACE[12], paddingRight: GUTTER }}>
                <SidebarToggle
                  testID="tools-sidebar-toggle"
                  open={sidebarOpen("tools")}
                  onToggle={() => setSidebarOpen("tools", !sidebarOpen("tools"))}
                />
                <TruncText
                  style={{ ...TYPE.strong, numberOfLines: 1, textOverflow: "ellipsis" }}
                  class="text-foreground"
                >
                  {group().plugin_name}
                </TruncText>
              </Toolbar>

              {/* Render interactive UI (`ui.html`) if available, otherwise headless (`index.js`) runner */}
              <View style={{ flex: 1, minHeight: 0 }}>
                <If
                  when={group().has_ui}
                  else={
                    <Each of={[group()]} key={(g) => g.plugin_id}>
                      {(g) => (
                        <HeadlessToolRunner
                          group={g()}
                          initialToolId={activeToolId()}
                          initialInputs={activeToolPayload()}
                          graphEditorEnabled={graphEditorEnabled()}
                        />
                      )}
                    </Each>
                  }
                >
                  <If when={webviewAlive()}>
                    <Each of={[group()]} key={(g) => g.plugin_id}>
                      {(g) => (
                        <PluginWebView
                          pluginId={g().plugin_id}
                          getInitialPayload={consumeInitialPayload}
                        />
                      )}
                    </Each>
                  </If>
                </If>
              </View>
            </View>
          )}
        </If>
      </View>

      {/* Confirmation dialog before removing a repository */}
      <Modal
        open={pendingRemoveRepo() !== undefined}
        onClose={() => pendingRemoveRepo.set(undefined)}
        width={420}
        testID="repo-remove-confirm-modal"
      >
        <If when={pendingRemoveRepo()}>
          {(repo) => (
            <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
              <DialogHeader
                icon="trash"
                tone="destructive"
                title={zhEn("移除扩展仓库？", "Remove extension repository?")}
                description={
                  isOfficialRepo(repo())
                    ? zhEn(
                        "移除官方扩展仓库后将不再显示官方推荐扩展，后续可随时一键恢复。",
                        "Removing the official repository hides recommended extensions until you restore it.",
                      )
                    : zhEn(
                        `移除后将不再从此地址拉取扩展目录：${repo().url}`,
                        `Extensions will no longer be fetched from: ${repo().url}`,
                      )
                }
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
                <Btn
                  testID="repo-remove-cancel"
                  variant="outline"
                  size="sm"
                  label={zhEn("取消", "Cancel")}
                  onPress={() => pendingRemoveRepo.set(undefined)}
                />
                <Btn
                  testID="repo-remove-confirm"
                  variant="danger"
                  size="sm"
                  label={zhEn("移除", "Remove")}
                  onPress={() => {
                    const target = repo();
                    pendingRemoveRepo.set(undefined);
                    void executeRemoveRepo(target);
                  }}
                />
              </View>
            </View>
          )}
        </If>
      </Modal>

      {/* Uninstall confirmation modal for locally installed extensions */}
      <Modal
        open={pendingUninstall() !== undefined}
        onClose={() => pendingUninstall.set(undefined)}
        width={420}
        testID="plugin-uninstall-modal"
      >
        <If when={pendingUninstall()}>
          {(plugin) => (
            <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
              <DialogHeader
                icon="trash"
                tone="destructive"
                title={zhEn(`卸载「${plugin().name}」？`, `Uninstall "${plugin().name}"?`)}
                description={zhEn(
                  "将从本地扩展目录中移除此扩展。你随时可以从仓库或安装包重新安装。",
                  "This removes the extension from your local directory. You can reinstall it anytime.",
                )}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
                <Btn
                  testID="plugin-uninstall-cancel"
                  label={zhEn("取消", "Cancel")}
                  variant="outline"
                  onPress={() => pendingUninstall.set(undefined)}
                />
                <Btn
                  testID="plugin-uninstall-confirm"
                  label={zhEn("卸载", "Uninstall")}
                  variant="danger"
                  onPress={() => {
                    const target = plugin();
                    pendingUninstall.set(undefined);
                    executeUninstall(target);
                  }}
                />
              </View>
            </View>
          )}
        </If>
      </Modal>

      <PluginTrustModal
        plugin={pendingTrustPlugin()}
        onConfirm={confirmTrustPlugin}
        onCancel={cancelTrustPlugin}
      />
    </View>
  );
}
