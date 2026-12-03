// Extension catalog state shared by Settings → Extensions and the in-place「获取更多」dialog
// (Phase 9D §5.1 / §5.2). It lives at module level so leaving and re-entering either surface
// neither refetches the repositories nor drops an install that is still running.

import { signal } from "nsh";
import type { PluginRepoConfigJs, PluginSummaryJs, RepoPluginEntryJs } from "xcpc-workstation/native";
import { t } from "./i18n";
import { extCategoriesOf, type ExtCategory } from "./extensionCategories";
import { isPendingTrust, pluginDescription, type ExtendedPluginSummary } from "./OjAccountsCard";
import {
  cachedPluginsOverview,
  notifyPluginsChanged,
  preview,
  refreshPluginsOverview,
  type GetMoreScope,
} from "./store";
import { showToast } from "./Toast";
import { formatPluginError } from "./tools/pluginErrors";

export interface CatalogEntryItem {
  repoUrl: string;
  repoName: string;
  entry: RepoPluginEntryJs;
}

export interface RepoFetchError {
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

/**
 * Whether a row belongs in the「获取更多」dialog for `scope`: only repository entries of the
 * category, and for an info segment only plugins that fill it. An entry without `provides`
 * (an index built before it existed) counts for every info segment.
 */
export function inGetMoreScope(row: ExtensionRow, scope: GetMoreScope): boolean {
  if (!row.catalog || !row.categories.includes(scope.category)) return false;
  if (!scope.provides) return true;
  const installed = row.installed?.provides ?? [];
  const provides = installed.length > 0 ? installed : (row.catalog.entry.provides ?? []);
  return provides.length === 0 || provides.includes(scope.provides);
}

export const fetchedRepoNames = signal<Record<string, string>>({});
export const catalogItems = signal<CatalogEntryItem[]>([]);
export const repoErrors = signal<RepoFetchError[]>([]);
export const loadingCatalog = signal(false);
export const busyStages = signal<Record<string, string>>({});
let catalogLoadedOnce = false;

export const installedPlugins = (): ExtendedPluginSummary[] =>
  (cachedPluginsOverview()?.plugins ?? []) as ExtendedPluginSummary[];

export function hasDistinctRepoName(repo: PluginRepoConfigJs): boolean {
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

function setBusyStage(id: string, stage: string | undefined) {
  const next = { ...busyStages() };
  if (stage === undefined) delete next[id];
  else next[id] = stage;
  busyStages.set(next);
}

/** Fetches the catalog once per session, unless entries are already there; `loadCatalog` refreshes. */
export function ensureCatalog() {
  if (cachedPluginsOverview() === undefined) refreshPluginsOverview(false);
  if (!catalogLoadedOnce && catalogItems().length === 0) void loadCatalog();
}

export async function loadCatalog() {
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

/**
 * Wraps up an install: refreshes every view that depends on plugins, then either reports
 * success or — for a plugin that still needs trust — returns it so the caller can ask.
 */
export function finishInstall(id: string | undefined, successText: string): ExtendedPluginSummary | undefined {
  notifyPluginsChanged(id ? [id] : []);
  const installed = id ? installedPlugins().find((p) => p.id === id) : undefined;
  if (installed && isPendingTrust(installed)) return installed;
  showToast({ tone: "success", text: successText });
  return undefined;
}

/** Installs (or updates) a catalog entry; resolves to the plugin when it still awaits trust. */
export async function installCatalogEntry(item: CatalogEntryItem): Promise<ExtendedPluginSummary | undefined> {
  const id = item.entry.id;
  if (busyStages()[id]) return undefined;
  setBusyStage(id, t("ext.downloading"));
  const stageTimer = setTimeout(() => {
    if (busyStages()[id]) setBusyStage(id, t("tools.installing"));
  }, 1400);
  try {
    const res = await preview.installPluginFromRepo(item.repoUrl, id);
    if (res.ok) {
      cachedPluginsOverview.set(res.overview ?? refreshPluginsOverview(true));
      return finishInstall(id, t("tools.installedToast", { name: item.entry.name }));
    }
    showToast({ tone: "issues", text: formatPluginError(res.error, t("tools.uiLoadFailed")) });
  } catch (err) {
    showToast({ tone: "issues", text: formatPluginError(err instanceof Error ? err.message : String(err)) });
  } finally {
    clearTimeout(stageTimer);
    setBusyStage(id, undefined);
  }
  return undefined;
}

export function trustInstalledPlugin(plugin: PluginSummaryJs) {
  const res = preview.trustPlugin(plugin.id);
  refreshPluginsOverview(true);
  notifyPluginsChanged([plugin.id]);
  if (res.ok) {
    showToast({ tone: "success", text: t("ext.trustedAndEnabled", { name: plugin.name }) });
  } else if (res.error) {
    showToast({ tone: "issues", text: formatPluginError(res.error) });
  }
}

export function deferTrustToast() {
  showToast({ tone: "info", text: t("ext.extensionInstalledAwaitingTrustConfirmation") });
}

/** Enables an installed (already trusted) plugin; returns whether it worked. */
export function enableInstalledPlugin(plugin: PluginSummaryJs): boolean {
  const res = preview.setPluginEnabled(plugin.id, true);
  if (res.ok) {
    refreshPluginsOverview(true);
    notifyPluginsChanged([plugin.id]);
    return true;
  }
  if (res.error) showToast({ tone: "issues", text: formatPluginError(res.error) });
  return false;
}
