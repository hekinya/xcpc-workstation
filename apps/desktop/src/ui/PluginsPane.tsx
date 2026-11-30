// Settings -> Plugins management view (Phase 4 UX overhaul + Phase 8E-UI convergence):
// Two clean sections — "OJ 账号" (shared OjAccountsCard with inline handle verify + auto-sync
// + "添加 OJ…" picker, sync controls with single-slot Toast feedback; default priority UI removed)
// and "工具与扩展" (clean tool/extension list, "安装插件…" filtering out oj_source plugins).

import { computed, effect, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import type { PluginsOverviewJs } from "xcpc-workstation/native";
import { t } from "./i18n";
import { Icon } from "./Icon";
import { Btn, tip } from "./kit";
import { Section, SectionEmpty, SectionRow } from "./layout";
import { AppMenu, MoreTrigger, type MenuEntry } from "./Menu";
import { DialogHeader, Modal } from "./Modal";
import {
  CredentialRows,
  isOverridesBuiltin,
  isPendingTrust,
  OjAccountsCard,
  PluginBadges,
  pluginDescription,
  presentSyncReportToast,
  type ExtendedPluginSummary,
} from "./OjAccountsCard";
import { PluginRepoBrowserModal } from "./PluginRepoBrowserModal";
import { PluginTrustModal } from "./PluginTrustModal";
import {
  cachedPluginsOverview,
  globalLastSyncedAt,
  notifyPluginsChanged,
  pluginsRevision,
  preview,
  refresh,
  refreshPluginsOverview,
  setGlobalLastSyncedAt,
} from "./store";
import { showToast } from "./Toast";
import { formatPluginError } from "./tools/pluginErrors";
import { zhEn } from "./training/locale";
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, SPACE } from "./tokens";

function formatSyncTime(iso?: string | null): string {
  if (!iso) return t("settings.plugins.neverSynced");
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Section 2 row: clean tool/extension row with status badges, trust confirmation, toggle switch and ⋯ overflow menu. */
function ToolPluginRow(props: {
  plugin: ExtendedPluginSummary;
  first?: boolean;
  onReload: () => void;
  onRequestTrust: (plugin: ExtendedPluginSummary) => void;
  onUnlinkOrRevert: (plugin: ExtendedPluginSummary) => void;
  onRequestUninstall: (plugin: ExtendedPluginSummary) => void;
}) {
  const p = () => props.plugin;

  const toggleEnabled = (next: boolean) => {
    const res = preview.setPluginEnabled(p().id, next);
    if (res.ok) {
      props.onReload();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const exportBuiltin = () => {
    const res = preview.exportBuiltinPlugin(p().id);
    if (res.ok) {
      showToast({ tone: "success", text: t("settings.plugins.exported") });
      props.onReload();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const moreEntries = (): MenuEntry[] => {
    const items: MenuEntry[] = [];
    if (p().origin === "builtin") {
      items.push({
        id: "export",
        label: t("settings.plugins.exportLocalCopy"),
        icon: "copy",
      });
    }
    if (p().isLinked) {
      items.push({
        id: "unlink",
        label: zhEn("取消开发链接", "Unlink dev plugin"),
        icon: "x",
      });
    } else if (isOverridesBuiltin(p())) {
      items.push({
        id: "revert",
        label: zhEn("恢复内置版本", "Restore built-in"),
        icon: "rotateCcw",
      });
    } else if (p().origin === "local") {
      items.push({
        id: "uninstall",
        label: zhEn("卸载", "Uninstall"),
        icon: "trash",
        destructive: true,
      });
    }
    return items;
  };

  const desc = () => pluginDescription(p());

  return (
    <View
      style={{
        paddingTop: SPACE[12],
        paddingBottom: SPACE[12],
        paddingLeft: SPACE[12],
        paddingRight: SPACE[12],
        gap: SPACE[8],
        borderTopWidth: props.first ? 0 : 1,
      }}
      class="border-border"
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
        <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: SPACE[6] }}>
            <Text style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
              {p().name}
            </Text>
            <PluginBadges plugin={p()} />
          </View>
          <If when={desc().length > 0}>
            <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
              {desc()}
            </Text>
          </If>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexShrink: 0 }}>
          <If when={!!p().lastError}>
            <View tooltip={tip(p().lastError!)}>
              <Icon name="triangleAlert" size="sm" tone="destructive" />
            </View>
          </If>
          <If
            when={isPendingTrust(p())}
            else={
              <Switch
                checked={p().enabled}
                onChange={(e) => toggleEnabled(e.checked)}
                trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
              />
            }
          >
            <Btn
              testID={`plugin-trust-btn-${p().id}`}
              variant="outline"
              size="sm"
              label={zhEn("确认信任", "Trust")}
              onPress={() => props.onRequestTrust(p())}
            />
          </If>
          <If when={moreEntries().length > 0}>
            <AppMenu
              align="end"
              entries={moreEntries()}
              onSelect={(id) => {
                if (id === "export") exportBuiltin();
                else if (id === "unlink" || id === "revert") props.onUnlinkOrRevert(p());
                else if (id === "uninstall") props.onRequestUninstall(p());
              }}
              trigger={<MoreTrigger testID={`plugin-more-${p().id}`} />}
            />
          </If>
        </View>
      </View>

      <CredentialRows plugin={p()} onReload={props.onReload} />
    </View>
  );
}

export function PluginsPane() {
  const initial = cachedPluginsOverview() ?? refreshPluginsOverview(false);
  if (globalLastSyncedAt() === null && initial.lastSyncedAt) {
    setGlobalLastSyncedAt(initial.lastSyncedAt);
  }
  const overview = signal<PluginsOverviewJs>(initial);
  const syncing = signal(false);
  const pendingTrustPlugin = signal<ExtendedPluginSummary | undefined>(undefined);
  const pendingUninstall = signal<ExtendedPluginSummary | undefined>(undefined);
  const repoBrowserOpen = signal(false);

  const syncOverviewFromStore = (reload = false) => {
    const next = refreshPluginsOverview(reload);
    overview.set(next);
    setGlobalLastSyncedAt(next.lastSyncedAt ?? null);
    if (reload) notifyPluginsChanged();
  };

  let lastPluginsRev = pluginsRevision();
  effect(() => {
    const rev = pluginsRevision();
    if (rev === lastPluginsRev) return;
    lastPluginsRev = rev;
    const next = cachedPluginsOverview() ?? refreshPluginsOverview(false);
    overview.set(next);
    setGlobalLastSyncedAt(next.lastSyncedAt ?? null);
  });

  const reloadOverview = () => {
    syncOverviewFromStore(true);
  };

  const ojPlugins = computed(() =>
    overview().plugins.filter((p) => p.capabilities.includes("oj_source")) as ExtendedPluginSummary[],
  );
  const toolPlugins = computed(() =>
    overview().plugins.filter((p) => !p.capabilities.includes("oj_source")) as ExtendedPluginSummary[],
  );

  const hasConfiguredAccount = computed(() =>
    ojPlugins().some((p) => p.enabled && (p.handle ?? "").trim().length > 0),
  );

  const effectiveLastSyncedAt = () => globalLastSyncedAt() ?? overview().lastSyncedAt ?? null;

  const runManualSync = async (full = false) => {
    if (syncing() || !hasConfiguredAccount()) return;
    syncing.set(true);
    showToast({
      tone: "info",
      text: full ? t("settings.plugins.fullSyncingToast") : t("settings.plugins.syncingToast"),
      durationMs: 60000,
    });
    try {
      const report = await preview.syncOj(null, full);
      syncOverviewFromStore(false);
      refresh();
      if (!report.ok && report.error) {
        showToast({ tone: "issues", text: report.error });
        return;
      }
      presentSyncReportToast(
        report.platforms ?? [],
        ojPlugins(),
        () => syncOverviewFromStore(false),
      );
    } catch (err) {
      showToast({
        tone: "issues",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      syncing.set(false);
    }
  };

  const toggleAutoSync = (enabled: boolean) => {
    const res = preview.setAutoSyncOnStartup(enabled);
    if (res.ok) {
      syncOverviewFromStore(false);
    } else if (res.error) {
      showToast({ tone: "issues", text: res.error });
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
        overview.set(nextOverview);
        setGlobalLastSyncedAt(nextOverview.lastSyncedAt ?? null);
        notifyPluginsChanged(res.pluginId ? [res.pluginId] : []);

        const installed = res.pluginId
          ? (nextOverview.plugins.find((p) => p.id === res.pluginId) as ExtendedPluginSummary | undefined)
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

  const confirmTrustPlugin = () => {
    const plugin = pendingTrustPlugin();
    if (!plugin) return;
    const res = preview.trustPlugin(plugin.id);
    pendingTrustPlugin.set(undefined);
    syncOverviewFromStore(false);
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
      text: zhEn("插件已安装，待确认信任后可用", "Plugin installed; awaiting trust confirmation"),
    });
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
      reloadOverview();
    } else if (res.error) {
      showToast({ tone: "issues", text: formatPluginError(res.error) });
    }
  };

  const syncMoreEntries = (): MenuEntry[] => [
    {
      id: "fullSync",
      label: t("settings.plugins.fullResync"),
      icon: "rotateCcw",
      disabled: syncing() || !hasConfiguredAccount(),
    },
  ];

  const installMenuEntries = (): MenuEntry[] => [
    { id: "repo", label: zhEn("从仓库浏览与安装…", "Browse repositories…"), icon: "search" },
    { id: "dir", label: t("settings.plugins.installDir"), icon: "folderPlus" },
    { id: "zip", label: t("settings.plugins.installZip"), icon: "fileDown" },
  ];

  return (
    <View style={{ gap: SPACE[24] }}>
      {/* Section 1: OJ Accounts & Sync (shared OjAccountsCard + Sync controls) */}
      <Section title={t("settings.plugins.ojAccountsSection")}>
        <OjAccountsCard
          mode="settings"
          plugins={ojPlugins()}
          onReload={() => syncOverviewFromStore(false)}
          onRequestTrust={(p) => pendingTrustPlugin.set(p)}
          onUnlinkOrRevert={executeUninstall}
          onRequestUninstall={(p) => pendingUninstall.set(p)}
        >
          {/* Sync trigger & status row */}
          <SectionRow
            trailing={
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                <Btn
                  testID="plugins-sync-now"
                  label={t("settings.plugins.syncNow")}
                  variant="outline"
                  size="sm"
                  icon="rotateCcw"
                  disabled={syncing() || !hasConfiguredAccount()}
                  tooltip={!hasConfiguredAccount() ? tip(t("settings.plugins.fillAccountFirst")) : undefined}
                  onPress={() => void runManualSync(false)}
                />
                <AppMenu
                  align="end"
                  entries={syncMoreEntries()}
                  onSelect={(id) => {
                    if (id === "fullSync") void runManualSync(true);
                  }}
                  trigger={<MoreTrigger testID="plugins-sync-more" />}
                />
              </View>
            }
          >
            <View style={{ gap: SPACE[2] }}>
              <Text style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                {t("settings.plugins.syncNowLabel")}
              </Text>
              <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                {hasConfiguredAccount()
                  ? t("settings.plugins.lastSyncedAt", { time: formatSyncTime(effectiveLastSyncedAt()) })
                  : t("settings.plugins.fillAccountFirst")}
              </Text>
            </View>
          </SectionRow>

          {/* Auto-sync toggle */}
          <SectionRow
            trailing={
              <Switch
                checked={overview().autoSyncOnStartup}
                onChange={(e) => toggleAutoSync(e.checked)}
                trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
              />
            }
          >
            <Text style={{ fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
              {t("settings.plugins.autoSyncLabel")}
            </Text>
          </SectionRow>
        </OjAccountsCard>
      </Section>

      {/* Section 2: Tools & Extensions */}
      <Section
        title={t("settings.plugins.toolsSection")}
        trailing={
          <AppMenu
            align="end"
            entries={installMenuEntries()}
            onSelect={(id) => {
              if (id === "repo") repoBrowserOpen.set(true);
              else if (id === "dir" || id === "zip") void installFromDialog(id);
            }}
            trigger={
              <Btn
                testID="plugins-install-trigger"
                label={t("settings.plugins.installPlugin")}
                size="sm"
                variant="outline"
                icon="plus"
              />
            }
          />
        }
      >
        <If when={toolPlugins().length === 0}>
          <SectionEmpty message={t("settings.plugins.empty")} />
        </If>
        <Each
          of={toolPlugins()}
          key={(p) => `${p.id}:${p.origin}:${p.enabled}:${Boolean(p.pendingTrust)}:${p.lastError ?? ""}`}
        >
          {(plugin) => (
            <ToolPluginRow
              plugin={plugin()}
              first={plugin().id === toolPlugins()[0]?.id}
              onReload={reloadOverview}
              onRequestTrust={(p) => pendingTrustPlugin.set(p)}
              onUnlinkOrRevert={executeUninstall}
              onRequestUninstall={(p) => pendingUninstall.set(p)}
            />
          )}
        </Each>
      </Section>

      {/* Third-party plugin trust confirmation modal */}
      <PluginTrustModal
        plugin={pendingTrustPlugin()}
        onConfirm={confirmTrustPlugin}
        onCancel={cancelTrustPlugin}
      />

      {/* Uninstall confirmation modal for locally installed plugins */}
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
                  "将从本地插件目录中移除此插件。你随时可以从仓库或安装包重新安装。",
                  "This removes the plugin from your local plugins directory. You can reinstall it anytime.",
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

      <PluginRepoBrowserModal
        open={repoBrowserOpen()}
        filterKind="tools"
        onClose={() => repoBrowserOpen.set(false)}
        onInstalled={(id) => {
          const next = refreshPluginsOverview(false);
          overview.set(next);
          const installed = next.plugins.find((p) => p.id === id) as ExtendedPluginSummary | undefined;
          if (installed && isPendingTrust(installed)) {
            repoBrowserOpen.set(false);
            pendingTrustPlugin.set(installed);
          }
        }}
      />
    </View>
  );
}
