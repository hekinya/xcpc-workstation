// Settings → Extensions (Phase 9D §5.1): the single place to manage every plugin — installed
// and installable entries from the subscribed repositories, updates, uninstall, trust,
// plugin credentials and the repository sources — filtered by six user-facing categories.

import { computed, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import type { PluginRepoConfigJs, PluginSummaryJs, RepoPluginEntryJs } from "xcpc-workstation/native";
import { EXT_CATEGORIES, extCategoriesOf, type ExtCategory, type ExtFilter } from "./extensionCategories";
import { t } from "./i18n";
import { Icon } from "./Icon";
import { Btn, IconBtn, Segmented, tip, TruncText } from "./kit";
import { FilterEmpty, PageLoading, Section, Spacer } from "./layout";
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
  cachedPluginsOverview,
  extensionsFilter,
  goInfoWiki,
  notifyPluginsChanged,
  openToolPlugin,
  pluginsRevision,
  preview,
  refreshPluginsOverview,
} from "./store";
import { MONO } from "./theme";
import { showToast } from "./Toast";
import { formatPluginError } from "./tools/pluginErrors";
import { parseJsonReport, type PluginToolGroup } from "./tools/types";
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "./tokens";

const DEFAULT_OFFICIAL_REPO_URL =
  "https://github.com/lihaoze123/xcpc-plugins/releases/download/official-latest/index.json";

export interface CatalogEntryItem {
  repoUrl: string;
  repoName: string;
  entry: RepoPluginEntryJs;
}

interface RepoFetchError {
  repoUrl: string;
  repoLabel: string;
  message: string;
}

export interface ExtensionRow {
  id: string;
  name: string;
  description: string;
  categories: ExtCategory[];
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

// Catalog state lives at module level so leaving and re-entering the pane neither refetches
// the repositories nor drops an install that is still running.
const fetchedRepoNames = signal<Record<string, string>>({});
const catalogItems = signal<CatalogEntryItem[]>([]);
const repoErrors = signal<RepoFetchError[]>([]);
const loadingCatalog = signal(false);
const busyStages = signal<Record<string, string>>({});
let catalogLoadedOnce = false;

const overview = () => cachedPluginsOverview() ?? { repos: [], plugins: [] };
const repos = (): PluginRepoConfigJs[] => overview().repos ?? [];
const installedPlugins = (): ExtendedPluginSummary[] => (overview().plugins ?? []) as ExtendedPluginSummary[];

function setBusyStage(id: string, stage: string | undefined) {
  const next = { ...busyStages() };
  if (stage === undefined) delete next[id];
  else next[id] = stage;
  busyStages.set(next);
}

async function loadCatalog() {
  catalogLoadedOnce = true;
  loadingCatalog.set(true);
  repoErrors.set([]);
  try {
    const repoList = refreshPluginsOverview(false).repos ?? [];
    if (repoList.length === 0) {
      catalogItems.set([]);
      return;
    }

    const collected: CatalogEntryItem[] = [];
    const errors: RepoFetchError[] = [];
    const namesPatch: Record<string, string> = { ...fetchedRepoNames() };

    if (typeof preview.fetchAllPluginRepoCatalogs === "function") {
      const catalog = await preview.fetchAllPluginRepoCatalogs();
      for (const item of catalog.plugins ?? []) {
        if (item.repoName && item.repoName.trim() && item.repoName.trim() !== item.repoUrl.trim()) {
          namesPatch[item.repoUrl.trim()] = item.repoName.trim();
        }
        collected.push({ repoUrl: item.repoUrl, repoName: item.repoName || item.repoUrl, entry: item.entry });
      }
      for (const e of catalog.errors ?? []) {
        errors.push({
          repoUrl: e.repoUrl,
          repoLabel:
            e.repoName && e.repoName.trim() && e.repoName.trim() !== e.repoUrl.trim() ? e.repoName.trim() : e.repoUrl,
          message: formatPluginError(e.error, t("ext.unableToReachRepository")),
        });
      }
      if (!catalog.ok && catalog.error && errors.length === 0) {
        errors.push({ repoUrl: "", repoLabel: t("ext.pluginRepository"), message: formatPluginError(catalog.error) });
      }
    } else if (typeof preview.fetchPluginRepoCatalog === "function") {
      const seen = new Set<string>();
      for (const repo of repoList) {
        const repoLabel = hasDistinctRepoName(repo) ? repo.name!.trim() : repo.url;
        try {
          const res = await preview.fetchPluginRepoCatalog(repo.url);
          if (!res?.ok) {
            errors.push({
              repoUrl: repo.url,
              repoLabel,
              message: formatPluginError(res?.error, t("ext.unableToReachRepository")),
            });
            continue;
          }
          if (res.name && res.name.trim() && res.name.trim() !== repo.url.trim()) {
            namesPatch[repo.url.trim()] = res.name.trim();
          }
          for (const entry of res.plugins ?? []) {
            if (seen.has(entry.id)) continue;
            seen.add(entry.id);
            collected.push({ repoUrl: repo.url, repoName: res.name || repo.name || repo.url, entry });
          }
        } catch (err) {
          errors.push({
            repoUrl: repo.url,
            repoLabel,
            message: formatPluginError(err instanceof Error ? err.message : String(err)),
          });
        }
      }
    }

    fetchedRepoNames.set(namesPatch);
    catalogItems.set(collected);
    repoErrors.set(deduplicateRepoErrors(errors));
  } catch (err) {
    repoErrors.set([
      {
        repoUrl: "",
        repoLabel: t("ext.pluginRepository"),
        message: formatPluginError(err instanceof Error ? err.message : String(err)),
      },
    ]);
  } finally {
    loadingCatalog.set(false);
  }
}

/** Builds the unified rows: repository entries first (catalog order), then installed-only plugins. */
export function buildExtensionRows(
  catalog: readonly CatalogEntryItem[],
  installed: readonly ExtendedPluginSummary[],
): ExtensionRow[] {
  const byId = new Map(installed.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const rows: ExtensionRow[] = [];
  for (const item of catalog) {
    const id = item.entry.id;
    if (seen.has(id)) continue;
    seen.add(id);
    const inst = byId.get(id);
    rows.push({
      id,
      name: inst?.name || item.entry.name,
      description: (inst ? pluginDescription(inst) : "") || item.entry.description || "",
      categories: extCategoriesOf(inst?.capabilities ?? item.entry.capabilities),
      catalog: item,
      installed: inst,
    });
  }
  for (const inst of installed) {
    if (seen.has(inst.id)) continue;
    seen.add(inst.id);
    rows.push({
      id: inst.id,
      name: inst.name,
      description: pluginDescription(inst),
      categories: extCategoriesOf(inst.capabilities),
      installed: inst,
    });
  }
  return rows;
}

function CategoryTag(props: { category: ExtCategory }) {
  const labelKey = () => EXT_CATEGORIES.find((c) => c.id === props.category)!.labelKey;
  return (
    <View
      class="bg-muted"
      style={{
        paddingLeft: SPACE[4],
        paddingRight: SPACE[4],
        paddingTop: SPACE[2],
        paddingBottom: SPACE[2],
        borderRadius: RADIUS.xs,
      }}
    >
      <Text style={{ fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
        {t(labelKey())}
      </Text>
    </View>
  );
}

export function ExtensionsPane() {
  if (cachedPluginsOverview() === undefined) refreshPluginsOverview(false);
  if (!catalogLoadedOnce) void loadCatalog();

  const newRepoUrl = signal("");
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

  const rows = computed(() => buildExtensionRows(catalogItems(), installedPlugins()));
  const visibleRows = computed(() => {
    const filter = extensionsFilter();
    return filter === "all" ? rows() : rows().filter((r) => r.categories.includes(filter));
  });

  const filterItems = computed(() => [
    { value: "all" as ExtFilter, label: t("ext.cat.all"), testID: "ext-filter-all" },
    ...EXT_CATEGORIES.map((c) => ({ value: c.id as ExtFilter, label: t(c.labelKey), testID: `ext-filter-${c.id}` })),
  ]);

  const toolPluginIds = computed<Set<string>>(() => {
    void pluginsRevision();
    return new Set(parseJsonReport<PluginToolGroup[]>(preview.pluginListTools(), []).map((g) => g.plugin_id));
  });

  const reloadInstalled = () => {
    refreshPluginsOverview(true);
    notifyPluginsChanged();
  };

  const afterInstall = (id: string | undefined, successText: string) => {
    notifyPluginsChanged(id ? [id] : []);
    const installed = id ? installedPlugins().find((p) => p.id === id) : undefined;
    if (installed && isPendingTrust(installed)) {
      pendingTrustPlugin.set(installed);
    } else {
      showToast({ tone: "success", text: successText });
    }
  };

  const installFromRepo = async (item: CatalogEntryItem) => {
    const id = item.entry.id;
    if (busyStages()[id]) return;
    setBusyStage(id, t("ext.downloading"));
    const stageTimer = setTimeout(() => {
      if (busyStages()[id]) setBusyStage(id, t("tools.installing"));
    }, 1400);
    try {
      const res = await preview.installPluginFromRepo(item.repoUrl, id);
      if (res.ok) {
        cachedPluginsOverview.set(res.overview ?? refreshPluginsOverview(true));
        afterInstall(id, t("tools.installedToast", { name: item.entry.name }));
      } else {
        showToast({ tone: "issues", text: formatPluginError(res.error, t("tools.uiLoadFailed")) });
      }
    } catch (err) {
      showToast({ tone: "issues", text: formatPluginError(err instanceof Error ? err.message : String(err)) });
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
        cachedPluginsOverview.set(res.overview ?? refreshPluginsOverview(true));
        afterInstall(res.pluginId ?? undefined, t("settings.plugins.installSuccess", { id: res.pluginId ?? "" }));
      } else if (res.error) {
        showToast({ tone: "issues", text: formatPluginError(res.error) });
      }
    } catch (err) {
      showToast({ tone: "issues", text: formatPluginError(err instanceof Error ? err.message : String(err)) });
    }
  };

  const togglePluginEnabled = (plugin: ExtendedPluginSummary, next: boolean) => {
    const res = preview.setPluginEnabled(plugin.id, next);
    if (res.ok) reloadInstalled();
    else if (res.error) showToast({ tone: "issues", text: formatPluginError(res.error) });
  };

  const exportBuiltin = (plugin: ExtendedPluginSummary) => {
    const res = preview.exportBuiltinPlugin(plugin.id);
    if (res.ok) {
      showToast({ tone: "success", text: t("settings.plugins.exported") });
      reloadInstalled();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const executeUninstall = (plugin: ExtendedPluginSummary) => {
    const res = preview.uninstallPlugin(plugin.id);
    if (res.ok) {
      if (plugin.isLinked) {
        showToast({ tone: "info", text: t("ext.unlinked", { name: plugin.name }) });
      } else if (isOverridesBuiltin(plugin)) {
        showToast({ tone: "success", text: t("ext.restoredBuiltIn", { name: plugin.name }) });
      } else {
        showToast({ tone: "info", text: t("ext.uninstalled", { name: plugin.name }) });
      }
      reloadInstalled();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const confirmTrustPlugin = (plugin: PluginSummaryJs) => {
    const res = preview.trustPlugin(plugin.id);
    pendingTrustPlugin.set(undefined);
    refreshPluginsOverview(true);
    notifyPluginsChanged([plugin.id]);
    if (res.ok) {
      showToast({ tone: "success", text: t("ext.trustedAndEnabled", { name: plugin.name }) });
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const cancelTrustPlugin = () => {
    if (!pendingTrustPlugin()) return;
    pendingTrustPlugin.set(undefined);
    showToast({ tone: "info", text: t("ext.extensionInstalledAwaitingTrustConfirmation") });
  };

  const addRepo = async () => {
    const url = newRepoUrl().trim();
    if (!url) return;
    const res = preview.addPluginRepo(url);
    if (res.ok) {
      newRepoUrl.set("");
      showToast({ tone: "success", text: t("ext.repositoryAdded") });
      await loadCatalog();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const restoreOfficialRepo = async () => {
    const res =
      typeof preview.restoreOfficialPluginRepo === "function"
        ? preview.restoreOfficialPluginRepo()
        : preview.addPluginRepo(DEFAULT_OFFICIAL_REPO_URL);
    if (res.ok) {
      showToast({ tone: "success", text: t("ext.officialRepositoryRestored") });
      await loadCatalog();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const removeRepo = async (repo: PluginRepoConfigJs) => {
    const res = preview.removePluginRepo(repo.url);
    if (res.ok) {
      showToast({ tone: "info", text: t("ext.repositoryRemoved") });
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
      items.push({ id: "unlink", label: t("ext.unlinkDevPlugin"), icon: "x" });
    } else if (isOverridesBuiltin(inst)) {
      items.push({ id: "revert", label: t("ext.restoreBuiltIn"), icon: "rotateCcw" });
    } else if (inst.origin === "local") {
      items.push({ id: "uninstall", label: t("ext.uninstall"), icon: "trash", destructive: true });
    }
    return items;
  };

  const localInstallMenuEntries = (): MenuEntry[] => [
    { id: "dir", label: t("settings.plugins.installDir"), icon: "folderPlus" },
    { id: "zip", label: t("settings.plugins.installZip"), icon: "fileDown" },
    { separator: true, id: "sep-reload" },
    { id: "reload", label: t("settings.plugins.reloadLocal"), icon: "refreshCw" },
  ];

  const emptyMessage = () =>
    repoErrors().length > 0
      ? t("ext.failedToLoadExtensionCatalogWithMessage", { message: repoErrors()[0]!.message })
      : repos().length === 0
        ? t("ext.noExtensionRepositoriesSubscribedRestore")
        : t("ext.noInstallableExtensionsFoundIn");

  return (
    <View testID="settings-extensions-pane" style={{ gap: SPACE[32] }}>
      <View style={{ gap: SPACE[12] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
          <Segmented
            autoWidth
            items={filterItems()}
            value={extensionsFilter()}
            onChange={(v) => extensionsFilter.set(v)}
          />
          <Spacer />
          <IconBtn
            testID="ext-refresh"
            icon="refreshCw"
            size="sm"
            disabled={loadingCatalog()}
            tooltip={tip(t("ext.refreshCatalog"))}
            onPress={() => void loadCatalog()}
          />
          <AppMenu
            align="end"
            entries={localInstallMenuEntries()}
            onSelect={(id) => {
              if (id === "dir" || id === "zip") void installFromDialog(id);
              else if (id === "reload") {
                reloadInstalled();
                void loadCatalog();
              }
            }}
            trigger={<MoreTrigger testID="ext-install-local-menu" />}
          />
        </View>

        <If when={!loadingCatalog() && repoErrors().length > 0 && rows().length > 0}>
          <View
            testID="repo-errors-banner"
            class="bg-muted/50"
            style={{ borderRadius: RADIUS.sm, padding: SPACE[12], gap: SPACE[4] }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Icon name="triangleAlert" size="sm" tone="destructive" />
              <Text style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                {t("ext.repositorySourceSFailedTo", { count: repoErrors().length })}
              </Text>
            </View>
            <Each of={repoErrors()} key={(e) => `${e.repoUrl}:${e.message}`}>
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

        <If when={loadingCatalog() && rows().length === 0}>
          <View style={{ minHeight: 160, alignItems: "center", justifyContent: "center" }}>
            <PageLoading active={true} />
          </View>
        </If>

        <If when={!loadingCatalog() && rows().length === 0}>
          <FilterEmpty message={emptyMessage()} />
        </If>

        <If when={rows().length > 0 && visibleRows().length === 0}>
          <FilterEmpty
            message={t("ext.filterEmpty")}
            clearLabel={t("ext.showAll")}
            onClear={() => extensionsFilter.set("all")}
          />
        </If>

        <If when={visibleRows().length > 0}>
          <View testID="ext-list">
            <Each of={visibleRows()} key={(r) => r.id}>
              {(row, idx) => {
                const inst = () => row().installed;
                const cat = () => row().catalog;
                const isUpdate = () =>
                  Boolean(inst() && cat() && inst()!.sourceRepo === cat()!.repoUrl && inst()!.version !== cat()!.entry.version);
                const stage = () => busyStages()[row().id];
                const entries = () => (inst() ? rowMoreEntries(inst()!) : []);
                const canOpenTool = () => toolPluginIds().has(row().id);
                const canOpenWiki = () =>
                  Boolean(!canOpenTool() && inst()?.enabled && inst()!.capabilities.includes("knowledge_pack"));
                // OJ credentials are entered next to the account in Settings → Accounts.
                const showCredentials = () =>
                  Boolean(inst() && inst()!.credentials.length > 0 && !inst()!.capabilities.includes("oj_source"));

                return (
                  <View
                    testID={`ext-row-${row().id}`}
                    class="border-border"
                    style={{
                      paddingTop: SPACE[12],
                      paddingBottom: SPACE[12],
                      gap: SPACE[8],
                      borderTopWidth: idx() === 0 ? 0 : 1,
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
                      <View style={{ flex: 1, minWidth: 0, gap: SPACE[4] }}>
                        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[6] }}>
                          <Text
                            style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold }}
                            class="text-foreground"
                          >
                            {row().name}
                          </Text>
                          <View
                            testID={`ext-row-tags-${row().id}`}
                            style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}
                          >
                            <Each of={row().categories} key={(c) => c}>
                              {(c) => <CategoryTag category={c()} />}
                            </Each>
                          </View>
                          <If when={Boolean(inst())}>
                            <PluginBadges plugin={inst()!} />
                          </If>
                        </View>
                        <If when={Boolean(row().description)}>
                          <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-secondary-foreground">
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
                                testID={`ext-install-${row().id}`}
                                variant="outline"
                                size="sm"
                                disabled={Boolean(stage())}
                                label={stage() ?? t("tools.install")}
                                onPress={() => void installFromRepo(cat()!)}
                                style={{ minWidth: 72 }}
                              />
                            </If>
                          }
                        >
                          <If when={isUpdate()}>
                            <Btn
                              testID={`ext-update-${row().id}`}
                              variant="outline"
                              size="sm"
                              disabled={Boolean(stage())}
                              label={stage() ?? t("ext.update")}
                              onPress={() => void installFromRepo(cat()!)}
                            />
                          </If>
                          <If
                            when={isPendingTrust(inst()!)}
                            else={
                              <>
                                <If when={canOpenTool()}>
                                  <Btn
                                    testID={`ext-open-${row().id}`}
                                    variant="outline"
                                    size="sm"
                                    label={t("ext.open")}
                                    onPress={() => openToolPlugin(row().id)}
                                  />
                                </If>
                                <If when={canOpenWiki()}>
                                  <Btn
                                    testID={`ext-open-wiki-${row().id}`}
                                    variant="outline"
                                    size="sm"
                                    label={t("ext.openWiki")}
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
                              testID={`ext-trust-${row().id}`}
                              variant="outline"
                              size="sm"
                              label={t("ext.trust")}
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
                              trigger={<MoreTrigger testID={`ext-more-${row().id}`} />}
                            />
                          </If>
                        </If>
                      </View>
                    </View>

                    <If when={showCredentials()}>
                      <CredentialRows plugin={inst()!} onReload={() => refreshPluginsOverview(false)} />
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      <Section separated title={t("ext.reposTitle")} description={t("ext.reposDesc")}>
        <View testID="repo-manager-panel" style={{ gap: SPACE[12] }}>
          <View style={{ flexDirection: "row", gap: SPACE[8], alignItems: "center" }}>
            <Input
              testID="repo-url-input"
              value={newRepoUrl()}
              placeholder="https://.../index.json"
              autoCapitalize="none"
              autoCorrect={false}
              onChange={(e) => newRepoUrl.set(e.value)}
              onSubmit={() => void addRepo()}
              class="h-8 px-2.5 rounded-md border border-border bg-card text-[12px] text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-1 focus:ring-inset focus:ring-ring transition-colors"
              style={{ flex: 1, fontFamily: MONO }}
            />
            <Btn
              testID="repo-add-btn"
              variant="outline"
              size="sm"
              label={t("ext.add")}
              disabled={!newRepoUrl().trim()}
              onPress={() => void addRepo()}
            />
          </View>

          <If when={!hasOfficialRepo()}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
              <Text style={TYPE.caption} class="text-secondary-foreground">
                {t("ext.officialExtensionRepositoryIsNot")}
              </Text>
              <Btn
                testID="repo-restore-official-btn"
                variant="outline"
                size="sm"
                icon="rotateCcw"
                label={t("ext.restoreOfficialRepo")}
                onPress={() => void restoreOfficialRepo()}
              />
            </View>
          </If>

          <If when={repos().length > 0}>
            <View>
              <Each of={repos()} key={(r) => r.url}>
                {(repo, idx) => {
                  const displayName = () => resolvedRepoName(repo());
                  const error = () => repoErrors().find((e) => e.repoUrl.trim() === repo().url.trim())?.message;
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
                        <If when={Boolean(displayName())}>
                          <TruncText
                            style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }}
                            class="text-foreground"
                          >
                            {displayName()}
                          </TruncText>
                        </If>
                        <TruncText
                          style={{
                            fontSize: displayName() ? FONT_SIZE.micro : FONT_SIZE.caption,
                            fontFamily: MONO,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                          class={displayName() ? "text-muted-foreground" : "text-foreground"}
                        >
                          {repo().url}
                        </TruncText>
                        <If when={error()}>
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
                        label={t("ext.remove")}
                        onPress={() => pendingRemoveRepo.set(repo())}
                      />
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Section>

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
                title={t("ext.removeExtensionRepository")}
                description={
                  isOfficialRepo(repo())
                    ? t("ext.removingTheOfficialRepositoryHides")
                    : t("ext.extensionsWillNoLongerBe", { url: repo().url })
                }
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
                <Btn
                  testID="repo-remove-cancel"
                  variant="outline"
                  size="sm"
                  label={t("common.cancel")}
                  onPress={() => pendingRemoveRepo.set(undefined)}
                />
                <Btn
                  testID="repo-remove-confirm"
                  variant="danger"
                  size="sm"
                  label={t("ext.remove")}
                  onPress={() => {
                    const target = repo();
                    pendingRemoveRepo.set(undefined);
                    void removeRepo(target);
                  }}
                />
              </View>
            </View>
          )}
        </If>
      </Modal>

      <Modal
        open={pendingUninstall() !== undefined}
        onClose={() => pendingUninstall.set(undefined)}
        width={420}
        testID="ext-uninstall-modal"
      >
        <If when={pendingUninstall()}>
          {(plugin) => (
            <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
              <DialogHeader
                icon="trash"
                tone="destructive"
                title={t("ext.uninstallConfirmTitle", { name: plugin().name })}
                description={t("ext.thisRemovesTheExtensionFrom")}
              />
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: SPACE[8] }}>
                <Btn
                  testID="ext-uninstall-cancel"
                  label={t("common.cancel")}
                  variant="outline"
                  onPress={() => pendingUninstall.set(undefined)}
                />
                <Btn
                  testID="ext-uninstall-confirm"
                  label={t("ext.uninstall")}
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

      <PluginTrustModal plugin={pendingTrustPlugin()} onConfirm={confirmTrustPlugin} onCancel={cancelTrustPlugin} />
    </View>
  );
}
