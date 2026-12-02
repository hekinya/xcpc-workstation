// Board & Local VP Hub (`docs/specs/info/board-vp.md`).
// Two explicit modes + strict anti-spoiler architecture:
// 1. VP Mode (`vp`, default): spoiler-free Finder-style 4-column cascade selector
//    (Category -> Year -> Contest -> Spoiler-Free Overview + Inline VP Config),
//    plus a toggleable VP History drawer. Never displays or fetches final standings.
// 2. Final Standings Mode (`standings`): collapsible left tree sidebar
//    (Category -> Year -> Contest) + full-width high-density StandingsTable + team timeline.
// 3. Active/Review VP (`VpView`): reactively mounted via `<If when={Boolean(activeVpSessionId())}>`.

import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { locale, t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, DelayedSpinner, FOCUS_RING, IconBtn, Segmented, tip, TruncText } from "../kit";
import { EmptyState, FilterEmpty, Sidebar, SidebarToggle, Spacer } from "../layout";
import { AppMenu, type MenuEntry } from "../Menu";
import { activeVpSessionId, bumpInfoRevision, infoRevision, preview } from "../store";
import { showToast } from "../Toast";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TOOLBAR, TYPE } from "../tokens";
import {
  buildBoardCategoryBuckets,
  buildBoardTree,
  buildBoardYearBuckets,
  filterBoardContests,
  formatClockHms,
  formatContestDate,
  formatContestDuration,
  formatRunTimestamp,
  isVpFinished,
  normalizeBoardCategory,
  parseInfoReport,
  validateVpStartForm,
} from "./infoLogic";
import { medalAccentStyle, medalLabel, StandingsTable } from "./StandingsTable";
import type {
  BoardContestSummary,
  BoardRow,
  BoardRuleSet,
  BoardStandings,
  TeamTimelineEntry,
  VpSession,
} from "./types";
import { VpView } from "./VpView";

export type BoardMode = "vp" | "standings";

const CASCADE_CAT_W = 144;
const CASCADE_YEAR_W = 108;
const CASCADE_CONTEST_W = 248;
const HISTORY_DRAWER_W = 304;

// Persist user's last VP team name across views within the session
let lastVpTeamName = "My Team";

export function boardCategoryLabel(cat: string | null | undefined): string {
  switch (normalizeBoardCategory(cat)) {
    case "icpc":
      return t("info.board.cat.icpc");
    case "ccpc":
      return t("info.board.cat.ccpc");
    case "provincial":
      return t("info.board.cat.provincial");
    case "invitational":
      return t("info.board.cat.invitational");
    case "school":
      return t("info.board.cat.school");
    default:
      return t("info.board.cat.custom");
  }
}

export function BoardView(props: {
  active: boolean;
  onOpenSourceManager: () => void;
  onBrowsePacks: () => void;
}) {
  const boardMode = signal<BoardMode>("vp");
  const contests = signal<BoardContestSummary[]>([]);
  const vpSessions = signal<VpSession[]>([]);

  // ── VP Mode: Finder Cascade & Inline Config State ──────────────────────────
  const vpSearchQuery = signal("");
  const vpCategory = signal<string | null>(null); // null = All
  const vpYear = signal<number | null | "all">("all");
  const vpSelectedContestId = signal<string | null>(null);
  const vpHistoryOpen = signal(false);

  // Inline VP launch config
  const vpTeamName = signal(lastVpTeamName);
  const vpRuleSet = signal<BoardRuleSet>("original");
  const vpApplyFreeze = signal(true);
  const vpFormError = signal<string | undefined>(undefined);
  const vpStarting = signal(false);

  // ── Final Standings Mode State ─────────────────────────────────────────────
  const standingsSidebarOpen = signal(true);
  const standingsSearchQuery = signal("");
  const collapsedCategories = signal<Record<string, boolean>>({});
  const collapsedYears = signal<Record<string, boolean>>({});
  const selectedStandingsContestId = signal<string | null>(null);

  const standings = signal<BoardStandings | null>(null);
  const loadingStandings = signal(false);
  const standingsError = signal<string | null>(null);

  const teamQuery = signal("");
  const officialOnly = signal(false);
  const groupFilter = signal<string | null>(null);
  const ruleSet = signal<BoardRuleSet>("original");
  const applyFreeze = signal(false);

  // Team timeline drawer
  const timelineTeam = signal<BoardRow | null>(null);
  const timelineEntries = signal<TeamTimelineEntry[]>([]);
  const loadingTimeline = signal(false);

  let standingsSeq = 0;
  let timelineSeq = 0;

  function loadDirectory() {
    const cRes = preview.infoListBoards(null, null, null, null, false, 500, 0);
    contests.set(parseInfoReport<BoardContestSummary[]>(cRes, []));
    const vRes = preview.infoListVpSessions(null, 100);
    vpSessions.set(parseInfoReport<VpSession[]>(vRes, []));
  }

  async function loadStandings(contestId: string) {
    const seq = ++standingsSeq;
    loadingStandings.set(true);
    standingsError.set(null);
    try {
      const q = teamQuery().trim() || null;
      const res = await preview.infoGetBoardStandingsAsync(
        contestId,
        null,
        applyFreeze(),
        ruleSet(),
        groupFilter(),
        q,
        q,
      );
      if (seq !== standingsSeq) return;
      if (!res.ok) {
        standingsError.set(res.error ?? t("info.board.standingsError"));
        standings.set(null);
        return;
      }
      const next = parseInfoReport<BoardStandings | null>(res, null);
      standings.set(next);
    } finally {
      if (seq === standingsSeq) loadingStandings.set(false);
    }
  }

  async function openTeamTimeline(row: BoardRow) {
    const cid = selectedStandingsContestId();
    if (!cid) return;
    if (timelineTeam()?.team_id === row.team_id) {
      timelineTeam.set(null);
      timelineEntries.set([]);
      return;
    }
    timelineTeam.set(row);
    const seq = ++timelineSeq;
    loadingTimeline.set(true);
    try {
      const res = await preview.infoGetBoardTeamTimelineAsync(cid, row.team_id, null, applyFreeze());
      if (seq !== timelineSeq) return;
      timelineEntries.set(parseInfoReport<TeamTimelineEntry[]>(res, []));
    } finally {
      if (seq === timelineSeq) loadingTimeline.set(false);
    }
  }

  async function handleImportLocal(pickFolder: boolean) {
    const res = await preview.infoImportLocalBoardDialog(pickFolder, {
      title: pickFolder ? t("info.board.dialog.importFolderTitle") : t("info.board.dialog.importFileTitle"),
      buttonLabel: t("info.board.dialog.importButton"),
      filterLabel: t("info.board.dialog.importFilter"),
    });
    if (!res.ok) {
      if (res.code !== "cancelled") {
        showToast({ tone: "issues", text: res.error ?? t("info.board.importLocal") });
      }
      return;
    }
    const imported = parseInfoReport<BoardContestSummary | null>(res, null);
    showToast({
      tone: "success",
      text: t("info.board.imported", { title: imported?.title ?? "" }),
    });
    bumpInfoRevision();
    loadDirectory();
    if (imported?.id) {
      if (boardMode() === "vp") {
        vpSelectedContestId.set(imported.id);
      } else {
        selectedStandingsContestId.set(imported.id);
      }
    }
  }

  function handleStartVp() {
    const contest = vpSelectedContest();
    if (!contest || vpStarting()) return;
    const err = validateVpStartForm(vpTeamName());
    if (err === "team_required") {
      vpFormError.set(t("info.vp.modal.teamRequired"));
      return;
    }
    vpFormError.set(undefined);
    vpStarting.set(true);
    try {
      const trimmedName = vpTeamName().trim();
      lastVpTeamName = trimmedName;
      const payload = {
        contest_id: contest.id,
        team_name: trimmedName,
        apply_freeze: vpApplyFreeze(),
        rule_set: vpRuleSet(),
      };
      const res = preview.infoStartVp(JSON.stringify(payload));
      if (!res.ok) {
        vpFormError.set(res.error ?? t("info.board.standingsError"));
        return;
      }
      const session = parseInfoReport<VpSession | null>(res, null);
      if (!session) {
        vpFormError.set(t("info.board.standingsError"));
        return;
      }
      vpHistoryOpen.set(false);
      loadDirectory();
      activeVpSessionId.set(session.id);
    } finally {
      vpStarting.set(false);
    }
  }

  function handleDeleteSession(id: string) {
    const res = preview.infoDeleteVpSession(id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("common.delete") });
      return;
    }
    loadDirectory();
  }

  // Reload directory when active or infoRevision bumps
  effect(() => {
    if (!props.active) return;
    void infoRevision();
    loadDirectory();
  });

  // ── VP Cascade Derived Lists ───────────────────────────────────────────────
  const vpSearchMatches = computed(() =>
    filterBoardContests(contests(), { query: vpSearchQuery() }),
  );
  const vpCategoryBuckets = computed(() => buildBoardCategoryBuckets(vpSearchMatches()));
  const vpYearBuckets = computed(() => buildBoardYearBuckets(vpSearchMatches(), vpCategory()));
  const vpCascadeContests = computed(() => {
    const cat = vpCategory();
    const yr = vpYear();
    return vpSearchMatches().filter((c) => {
      if (cat && normalizeBoardCategory(c.category) !== cat) return false;
      if (yr !== "all") {
        const cy = typeof c.year === "number" && Number.isFinite(c.year) ? c.year : null;
        if (cy !== yr) return false;
      }
      return true;
    });
  });

  // Auto-select first contest in VP cascade when selection becomes invalid
  effect(() => {
    const list = vpCascadeContests();
    const cur = vpSelectedContestId();
    if (list.length === 0) {
      if (cur !== null) vpSelectedContestId.set(null);
      return;
    }
    if (!cur || !list.some((c) => c.id === cur)) {
      vpSelectedContestId.set(list[0].id);
    }
  });

  const vpSelectedContest = computed(
    () => vpCascadeContests().find((c) => c.id === vpSelectedContestId()) ?? null,
  );

  // ── Final Standings Derived Lists ──────────────────────────────────────────
  const standingsFilteredContests = computed(() =>
    filterBoardContests(contests(), { query: standingsSearchQuery() }),
  );
  const standingsTree = computed(() => buildBoardTree(standingsFilteredContests()));
  const selectedStandingsContest = computed(
    () => contests().find((c) => c.id === selectedStandingsContestId()) ?? null,
  );

  // Only load standings when explicitly in Final Standings mode (strict anti-spoiler!)
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    if (!props.active || activeVpSessionId() || boardMode() !== "standings") return;
    const cid = selectedStandingsContestId();
    void teamQuery();
    void groupFilter();
    void ruleSet();
    void applyFreeze();
    if (!cid) {
      standings.set(null);
      timelineTeam.set(null);
      return;
    }
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      void loadStandings(cid);
    }, 80);
  });

  const importMenuEntries = computed<MenuEntry[]>(() => [
    { id: "file", label: t("info.board.importFile"), icon: "fileText" },
    { id: "folder", label: t("info.board.importFolder"), icon: "folderOpen" },
  ]);

  const groupMenuEntries = computed<MenuEntry[]>(() => {
    const groups = selectedStandingsContest()?.meta.groups ?? {};
    const entries: MenuEntry[] = [
      { id: "__all__", label: t("info.board.allGroups"), icon: !groupFilter() ? "check" : undefined },
    ];
    for (const [k, label] of Object.entries(groups)) {
      entries.push({
        id: k,
        label: label || k,
        icon: groupFilter() === k ? "check" : undefined,
      });
    }
    return entries;
  });

  function toggleTreeCategory(cat: string) {
    collapsedCategories.set({ ...collapsedCategories(), [cat]: !collapsedCategories()[cat] });
  }

  function toggleTreeYear(cat: string, year: number | null) {
    const key = `${cat}:${year ?? "none"}`;
    collapsedYears.set({ ...collapsedYears(), [key]: !collapsedYears()[key] });
  }

  // Reactive top-level switch: immediately mounts VpView when activeVpSessionId is set
  return (
    <If
      when={Boolean(activeVpSessionId())}
      else={
        <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} testID="info-board-view">
          {/* Top Mode Bar */}
          <View
            class="border-b border-border bg-card"
            style={{
              height: TOOLBAR,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE[8],
              paddingHorizontal: SPACE[12],
              flexShrink: 0,
            }}
          >
            <If when={boardMode() === "standings"}>
              <SidebarToggle
                testID="board-standings-sidebar-toggle"
                open={standingsSidebarOpen()}
                onToggle={() => standingsSidebarOpen.set(!standingsSidebarOpen())}
              />
            </If>

            <Segmented
              autoWidth
              size="sm"
              items={[
                { value: "vp" as const, label: t("info.board.mode.vp"), testID: "board-mode-vp" },
                { value: "standings" as const, label: t("info.board.mode.standings"), testID: "board-mode-standings" },
              ]}
              value={boardMode()}
              onChange={(v) => boardMode.set(v)}
            />

            <If when={boardMode() === "vp"}>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  width: 240,
                  height: CONTROL.sm,
                  borderRadius: RADIUS.sm,
                  paddingHorizontal: SPACE[8],
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE[6],
                }}
              >
                <Icon name="search" size="sm" tone="muted-foreground" />
                <Input
                  testID="board-vp-search-input"
                  value={vpSearchQuery()}
                  placeholder={t("info.board.searchPlaceholder")}
                  onChange={(e) => vpSearchQuery.set(e.value)}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ flex: 1, height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                />
              </View>
            </If>

            <Spacer />

            <If when={boardMode() === "vp"}>
              <Btn
                testID="board-vp-history-toggle"
                size="sm"
                variant={vpHistoryOpen() ? "primary" : "outline"}
                icon="list"
                label={
                  vpSessions().length > 0
                    ? `${t("info.board.vpHistory")} (${vpSessions().length})`
                    : t("info.board.vpHistory")
                }
                onPress={() => vpHistoryOpen.set(!vpHistoryOpen())}
              />
            </If>

            <AppMenu
              entries={importMenuEntries()}
              align="end"
              minWidth={210}
              onSelect={(id) => {
                if (id === "file") void handleImportLocal(false);
                else if (id === "folder") void handleImportLocal(true);
              }}
              trigger={
                <Btn
                  testID="board-import-local-btn"
                  size="sm"
                  variant="outline"
                  icon="upload"
                  label={t("info.board.importLocal")}
                />
              }
            />
          </View>

          {/* ── MODE 1: VP Mode (Spoiler-Free Finder Cascade Selector) ── */}
          <If when={boardMode() === "vp"}>
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} testID="board-vp-mode">
              <If
                when={contests().length > 0}
                else={
                  <View style={{ flex: 1, padding: SPACE[24], alignItems: "center", justifyContent: "center" }}>
                    <EmptyState
                      icon="trophy"
                      title={t("info.board.emptyTitle")}
                      hint={t("info.board.emptyDesc")}
                      action={
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap", justifyContent: "center" }}>
                          <Btn variant="primary" size="sm" label={t("info.action.addBoardSource")} onPress={props.onOpenSourceManager} />
                          <Btn variant="outline" size="sm" label={t("info.action.browsePlugins")} onPress={props.onBrowsePacks} />
                        </View>
                      }
                    />
                  </View>
                }
              >
                <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} testID="board-vp-cascade">
                  {/* Column 1: Categories */}
                  <View
                    class="border-r border-border bg-card"
                    style={{ width: CASCADE_CAT_W, flexShrink: 0, flexDirection: "column", minHeight: 0 }}
                    testID="board-cascade-col-category"
                  >
                    <View class="border-b border-border" style={{ paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                      <Text style={{ ...TYPE.micro, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                        {t("info.board.cascade.category")}
                      </Text>
                    </View>
                    <Scroll style={{ flex: 1 }}>
                      <View style={{ padding: SPACE[6], gap: SPACE[2] }}>
                        <View
                          testID="board-cascade-cat-all"
                          class={vpCategory() === null ? "bg-accent" : "hover:bg-muted/50"}
                          style={{
                            height: CONTROL.md,
                            borderRadius: RADIUS.sm,
                            paddingHorizontal: SPACE[8],
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: SPACE[6],
                          }}
                          onPress={() => {
                            vpCategory.set(null);
                            vpYear.set("all");
                          }}
                        >
                          <Text
                            style={{
                              fontSize: FONT_SIZE.caption,
                              fontWeight: vpCategory() === null ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                              flex: 1,
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                            class="text-foreground"
                          >
                            {t("info.board.cascade.all")}
                          </Text>
                          <Text
                            style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }}
                            class="text-muted-foreground"
                          >
                            {String(vpSearchMatches().length)}
                          </Text>
                        </View>
                        {vpCategoryBuckets().map((bucket) => {
                          const active = vpCategory() === bucket.key;
                          return (
                            <View
                              testID={`board-cascade-cat-${bucket.key}`}
                              class={active ? "bg-accent" : "hover:bg-muted/50"}
                              style={{
                                height: CONTROL.md,
                                borderRadius: RADIUS.sm,
                                paddingHorizontal: SPACE[8],
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: SPACE[6],
                              }}
                              onPress={() => {
                                vpCategory.set(bucket.key);
                                vpYear.set("all");
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: FONT_SIZE.caption,
                                  fontWeight: active ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                  flex: 1,
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                                class="text-foreground"
                              >
                                {boardCategoryLabel(bucket.key)}
                              </Text>
                              <Text
                                style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }}
                                class="text-muted-foreground"
                              >
                                {String(bucket.count)}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </Scroll>
                  </View>

                  {/* Column 2: Years (descending) */}
                  <View
                    class="border-r border-border bg-card"
                    style={{ width: CASCADE_YEAR_W, flexShrink: 0, flexDirection: "column", minHeight: 0 }}
                    testID="board-cascade-col-year"
                  >
                    <View class="border-b border-border" style={{ paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                      <Text style={{ ...TYPE.micro, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                        {t("info.board.cascade.year")}
                      </Text>
                    </View>
                    <Scroll style={{ flex: 1 }}>
                      <View style={{ padding: SPACE[6], gap: SPACE[2] }}>
                        <View
                          testID="board-cascade-year-all"
                          class={vpYear() === "all" ? "bg-accent" : "hover:bg-muted/50"}
                          style={{
                            height: CONTROL.md,
                            borderRadius: RADIUS.sm,
                            paddingHorizontal: SPACE[8],
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: SPACE[4],
                          }}
                          onPress={() => vpYear.set("all")}
                        >
                          <Text
                            style={{
                              fontSize: FONT_SIZE.caption,
                              fontWeight: vpYear() === "all" ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                              flex: 1,
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                            class="text-foreground"
                          >
                            {t("info.board.cascade.all")}
                          </Text>
                        </View>
                        {vpYearBuckets().map((bucket) => {
                          const active = vpYear() === bucket.year;
                          const label = bucket.year != null ? String(bucket.year) : t("info.board.cat.custom");
                          return (
                            <View
                              testID={`board-cascade-year-${bucket.year ?? "none"}`}
                              class={active ? "bg-accent" : "hover:bg-muted/50"}
                              style={{
                                height: CONTROL.md,
                                borderRadius: RADIUS.sm,
                                paddingHorizontal: SPACE[8],
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: SPACE[4],
                              }}
                              onPress={() => vpYear.set(bucket.year)}
                            >
                              <Text
                                style={{
                                  fontSize: FONT_SIZE.caption,
                                  fontWeight: active ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                  fontVariant: ["tabular-nums"],
                                  flex: 1,
                                  numberOfLines: 1,
                                  textOverflow: "ellipsis",
                                }}
                                class="text-foreground"
                              >
                                {label}
                              </Text>
                              <Text
                                style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }}
                                class="text-muted-foreground"
                              >
                                {String(bucket.count)}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </Scroll>
                  </View>

                  {/* Column 3: Contest List */}
                  <View
                    class="border-r border-border bg-card"
                    style={{ width: CASCADE_CONTEST_W, flexShrink: 0, flexDirection: "column", minHeight: 0 }}
                    testID="board-cascade-col-contest"
                  >
                    <View class="border-b border-border" style={{ paddingHorizontal: SPACE[12], paddingVertical: SPACE[8] }}>
                      <Text style={{ ...TYPE.micro, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                        {t("info.board.cascade.contest")}
                      </Text>
                    </View>
                    <If
                      when={vpCascadeContests().length > 0}
                      else={
                        <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
                          <FilterEmpty
                            message={t("info.board.emptyFilter")}
                            onClear={() => {
                              vpSearchQuery.set("");
                              vpCategory.set(null);
                              vpYear.set("all");
                            }}
                          />
                        </View>
                      }
                    >
                      <Scroll style={{ flex: 1 }}>
                        <View style={{ padding: SPACE[6], gap: SPACE[2] }}>
                          {vpCascadeContests().map((c) => {
                            const active = vpSelectedContestId() === c.id;
                            return (
                              <View
                                testID={`board-vp-contest-${c.id}`}
                                class={active ? "bg-accent" : "hover:bg-muted/50"}
                                style={{
                                  height: CONTROL.lg,
                                  borderRadius: RADIUS.sm,
                                  paddingHorizontal: SPACE[8],
                                  flexDirection: "row",
                                  alignItems: "center",
                                  gap: SPACE[6],
                                }}
                                onPress={() => {
                                  vpSelectedContestId.set(c.id);
                                  vpFormError.set(undefined);
                                }}
                              >
                                <TruncText
                                  style={{
                                    fontSize: FONT_SIZE.caption,
                                    lineHeight: LINE_HEIGHT.caption,
                                    fontWeight: active ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                    flex: 1,
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                  class="text-foreground"
                                >
                                  {c.title}
                                </TruncText>
                                {c.is_cached ? (
                                  <View
                                    class="bg-primary/12"
                                    style={{
                                      paddingHorizontal: SPACE[4],
                                      paddingVertical: SPACE[0],
                                      borderRadius: RADIUS.xs,
                                      flexShrink: 0,
                                    }}
                                  >
                                    <Text
                                      style={{
                                        fontSize: FONT_SIZE.micro,
                                        numberOfLines: 1,
                                        textOverflow: "ellipsis",
                                      }}
                                      class="text-primary"
                                    >
                                      {t("info.board.cached")}
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      </Scroll>
                    </If>
                  </View>

                  {/* Column 4: Spoiler-Free Overview + Inline VP Configuration */}
                  <View style={{ flex: 1, minWidth: 0, minHeight: 0 }} testID="board-cascade-col-config">
                    <If
                      when={Boolean(vpSelectedContest())}
                      else={
                        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE[24] }}>
                          <Text style={TYPE.body} class="text-muted-foreground">
                            {t("info.board.vpSelectPrompt")}
                          </Text>
                        </View>
                      }
                    >
                      <Scroll style={{ flex: 1 }}>
                        <View style={{ padding: SPACE[20], gap: SPACE[16], maxWidth: 640 }}>
                          {/* Section 1: Spoiler-Free Contest Overview */}
                          <View
                            testID="board-vp-overview-card"
                            class="bg-muted/25 border border-border"
                            style={{ borderRadius: RADIUS.md, padding: SPACE[16], gap: SPACE[12] }}
                          >
                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
                              <Text style={TYPE.micro} class="text-muted-foreground">
                                {t("info.board.vpOverviewTitle")}
                              </Text>
                              <View
                                class="bg-primary/12"
                                style={{
                                  paddingVertical: SPACE[2],
                                  paddingHorizontal: SPACE[6],
                                  borderRadius: RADIUS.xs,
                                }}
                              >
                                <Text
                                  style={{
                                    fontSize: FONT_SIZE.micro,
                                    fontWeight: FONT_WEIGHT.semibold,
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                  class="text-primary"
                                >
                                  {t("info.vp.antiSpoilerBadge")}
                                </Text>
                              </View>
                            </View>

                            <Text
                              style={{
                                fontSize: FONT_SIZE.title,
                                lineHeight: LINE_HEIGHT.title,
                                fontWeight: FONT_WEIGHT.semibold,
                              }}
                              class="text-foreground"
                            >
                              {vpSelectedContest()?.title ?? ""}
                            </Text>

                            {/* Spoiler-free facts (spaced cleanly, ZERO solve rates, ZERO rankings) */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[16], flexWrap: "wrap" }}>
                              {vpSelectedContest()?.start_time ? (
                                <View style={{ gap: SPACE[2] }}>
                                  <Text style={TYPE.micro} class="text-muted-foreground">
                                    {t("info.board.overview.date")}
                                  </Text>
                                  <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-foreground">
                                    {formatContestDate(vpSelectedContest()!.start_time)}
                                  </Text>
                                </View>
                              ) : null}

                              <View style={{ gap: SPACE[2] }}>
                                <Text style={TYPE.micro} class="text-muted-foreground">
                                  {t("info.board.overview.duration")}
                                </Text>
                                <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-foreground">
                                  {formatContestDuration(vpSelectedContest()?.duration_seconds ?? 18000, locale())}
                                </Text>
                              </View>

                              {vpSelectedContest()!.problem_count > 0 ? (
                                <View style={{ gap: SPACE[2] }}>
                                  <Text style={TYPE.micro} class="text-muted-foreground">
                                    {t("info.board.overview.problems")}
                                  </Text>
                                  <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-foreground">
                                    {t("info.board.problemsCount", { count: vpSelectedContest()!.problem_count })}
                                  </Text>
                                </View>
                              ) : null}
                            </View>

                            {/* Medal quota (spaced cleanly, NEVER `·` or `|`) */}
                            {vpSelectedContest()?.meta.medals ? (
                              <View style={{ gap: SPACE[6] }}>
                                <Text style={TYPE.micro} class="text-muted-foreground">
                                  {t("info.board.overview.medals")}
                                </Text>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
                                  {(["gold", "silver", "bronze"] as const).map((tier) => {
                                    const m = vpSelectedContest()!.meta.medals!;
                                    const val = m[tier];
                                    const style = medalAccentStyle(tier);
                                    const formatted = m.mode === "count" ? String(val) : `${Math.round(val * 100)}%`;
                                    return (
                                      <View
                                        style={{
                                          flexDirection: "row",
                                          alignItems: "center",
                                          gap: SPACE[4],
                                          paddingVertical: SPACE[2],
                                          paddingHorizontal: SPACE[8],
                                          borderRadius: RADIUS.xs,
                                          backgroundColor: style?.bg,
                                        }}
                                      >
                                        <Text
                                          style={{
                                            fontSize: FONT_SIZE.micro,
                                            fontWeight: FONT_WEIGHT.semibold,
                                            color: style?.fg,
                                            numberOfLines: 1,
                                            textOverflow: "ellipsis",
                                          }}
                                        >
                                          {medalLabel(tier)}
                                        </Text>
                                        <Text
                                          style={{
                                            fontSize: FONT_SIZE.micro,
                                            fontVariant: ["tabular-nums"],
                                            color: style?.fg,
                                            numberOfLines: 1,
                                            textOverflow: "ellipsis",
                                          }}
                                        >
                                          {formatted}
                                        </Text>
                                      </View>
                                    );
                                  })}
                                </View>
                              </View>
                            ) : null}

                            {/* Groups list */}
                            {Object.keys(vpSelectedContest()?.meta.groups ?? {}).length > 0 ? (
                              <View style={{ gap: SPACE[6] }}>
                                <Text style={TYPE.micro} class="text-muted-foreground">
                                  {t("info.board.overview.groups")}
                                </Text>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], flexWrap: "wrap" }}>
                                  {Object.entries(vpSelectedContest()!.meta.groups!).map(([k, label]) => (
                                    <View
                                      class="bg-card border border-border"
                                      style={{
                                        paddingVertical: SPACE[2],
                                        paddingHorizontal: SPACE[8],
                                        borderRadius: RADIUS.xs,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          fontSize: FONT_SIZE.micro,
                                          numberOfLines: 1,
                                          textOverflow: "ellipsis",
                                        }}
                                        class="text-secondary-foreground"
                                      >
                                        {label || k}
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                              </View>
                            ) : null}
                          </View>

                          {/* Section 2: Inline VP Configuration (no modal, no OJ bindings) */}
                          <View
                            testID="board-vp-config-card"
                            class="bg-card border border-border"
                            style={{ borderRadius: RADIUS.md, padding: SPACE[16], gap: SPACE[16] }}
                          >
                            <Text style={{ ...TYPE.strong }} class="text-foreground">
                              {t("info.board.vpConfigTitle")}
                            </Text>

                            {/* Scoring Ruleset */}
                            <View style={{ gap: SPACE[6] }}>
                              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
                                {t("info.vp.modal.ruleSet")}
                              </Text>
                              <Segmented
                                autoWidth
                                items={[
                                  { value: "original" as const, label: t("info.board.rule.original"), testID: "vp-rule-original" },
                                  { value: "icpc" as const, label: t("info.board.rule.icpcFull"), testID: "vp-rule-icpc" },
                                  { value: "ccpc2026" as const, label: t("info.board.rule.ccpc2026"), testID: "vp-rule-ccpc2026" },
                                ]}
                                value={vpRuleSet()}
                                onChange={(v) => vpRuleSet.set(v)}
                              />
                            </View>

                            {/* Freeze simulation toggle (default ON) */}
                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
                              <View style={{ flex: 1, gap: SPACE[2] }}>
                                <Text style={{ ...TYPE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                                  {t("info.vp.modal.applyFreeze")}
                                </Text>
                                <Text style={TYPE.caption} class="text-muted-foreground">
                                  {t("info.vp.modal.applyFreezeDesc")}
                                </Text>
                              </View>
                              <Switch
                                testID="vp-inline-freeze-switch"
                                checked={vpApplyFreeze()}
                                onChange={(e) => vpApplyFreeze.set(e.checked)}
                                trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                                thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
                              />
                            </View>

                            {/* Virtual team name */}
                            <View style={{ gap: SPACE[6] }}>
                              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
                                {t("info.vp.modal.teamName")}
                              </Text>
                              <View
                                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                                style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
                              >
                                <Input
                                  testID="vp-inline-team-input"
                                  value={vpTeamName()}
                                  placeholder={t("info.vp.modal.teamPlaceholder")}
                                  onChange={(e) => {
                                    vpTeamName.set(e.value);
                                    if (vpFormError()) vpFormError.set(undefined);
                                  }}
                                  onSubmit={handleStartVp}
                                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                                  style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
                                />
                              </View>
                            </View>

                            {/* Fixed error slot */}
                            <If when={Boolean(vpFormError())}>
                              <TruncText
                                testID="vp-inline-error"
                                style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }}
                                class="text-destructive"
                              >
                                {vpFormError() ?? ""}
                              </TruncText>
                            </If>

                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
                              <Btn
                                testID="vp-inline-start-btn"
                                variant="primary"
                                icon="play"
                                label={t("info.vp.startNow")}
                                disabled={vpStarting()}
                                onPress={handleStartVp}
                              />
                            </View>
                          </View>
                        </View>
                      </Scroll>
                    </If>
                  </View>
                </View>
              </If>

              {/* Slide-over VP History Drawer */}
              <If when={vpHistoryOpen()}>
                <View
                  testID="board-vp-history-drawer"
                  class="border-l border-border bg-card"
                  style={{ width: HISTORY_DRAWER_W, flexShrink: 0, flexDirection: "column", minHeight: 0 }}
                >
                  <View
                    class="border-b border-border"
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: SPACE[12],
                      paddingVertical: SPACE[8],
                    }}
                  >
                    <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                      {t("info.board.vpHistory")}
                    </Text>
                    <IconBtn
                      size="sm"
                      icon="x"
                      tone="muted-foreground"
                      tooltip={tip(t("common.close"))}
                      onPress={() => vpHistoryOpen.set(false)}
                    />
                  </View>
                  <If
                    when={vpSessions().length > 0}
                    else={
                      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE[16] }}>
                        <Text style={TYPE.caption} class="text-muted-foreground">
                          {t("info.vp.noHistory")}
                        </Text>
                      </View>
                    }
                  >
                    <Scroll style={{ flex: 1 }}>
                      <View style={{ padding: SPACE[8], gap: SPACE[6] }}>
                        {vpSessions().map((s) => {
                          const done = isVpFinished(s);
                          const medalStyle = medalAccentStyle(s.final_medal);
                          return (
                            <View
                              testID={`vp-history-item-${s.id}`}
                              class="hover:bg-muted/50 border border-border"
                              style={{
                                borderRadius: RADIUS.sm,
                                paddingHorizontal: SPACE[12],
                                paddingVertical: SPACE[8],
                                gap: SPACE[4],
                              }}
                              onPress={() => activeVpSessionId.set(s.id)}
                            >
                              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                                <TruncText
                                  style={{
                                    fontSize: FONT_SIZE.caption,
                                    lineHeight: LINE_HEIGHT.caption,
                                    fontWeight: FONT_WEIGHT.semibold,
                                    flex: 1,
                                    numberOfLines: 1,
                                    textOverflow: "ellipsis",
                                  }}
                                  class="text-foreground"
                                >
                                  {s.contest_title}
                                </TruncText>
                                <IconBtn
                                  size="sm"
                                  icon="trash"
                                  tone="muted-foreground"
                                  tooltip={tip(t("info.vp.deleteSession"))}
                                  onPress={() => handleDeleteSession(s.id)}
                                />
                              </View>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
                                <Text style={{ fontSize: FONT_SIZE.micro }} class="text-secondary-foreground">
                                  {s.team_name}
                                </Text>
                                <Text
                                  style={{ fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold }}
                                  class={done ? "text-muted-foreground" : "text-primary"}
                                >
                                  {done ? t("info.vp.status.finished") : t("info.vp.status.running")}
                                </Text>
                                {done && s.final_rank != null ? (
                                  <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-foreground">
                                    {`#${s.final_rank}`}
                                  </Text>
                                ) : (
                                  <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                                    {formatClockHms(s.elapsed_seconds)}
                                  </Text>
                                )}
                                {done && s.final_medal ? (
                                  <Text
                                    style={{ fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.semibold, color: medalStyle?.fg }}
                                  >
                                    {medalLabel(s.final_medal)}
                                  </Text>
                                ) : null}
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    </Scroll>
                  </If>
                </View>
              </If>
            </View>
          </If>

          {/* ── MODE 2: Final Standings Mode (Collapsible Tree Sidebar + Full-Width Table) ── */}
          <If when={boardMode() === "standings"}>
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} testID="board-standings-mode">
              <Sidebar open={standingsSidebarOpen()} width="wide" testID="board-standings-sidebar">
                <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }}>
                  <View style={{ padding: SPACE[8], flexShrink: 0 }} class="border-b border-border">
                    <View
                      class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                      style={{
                        height: CONTROL.sm,
                        borderRadius: RADIUS.sm,
                        paddingHorizontal: SPACE[8],
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE[6],
                      }}
                    >
                      <Icon name="search" size="sm" tone="muted-foreground" />
                      <Input
                        testID="board-standings-search-input"
                        value={standingsSearchQuery()}
                        placeholder={t("info.board.searchPlaceholder")}
                        onChange={(e) => standingsSearchQuery.set(e.value)}
                        class="bg-transparent text-foreground placeholder:text-muted-foreground"
                        style={{ flex: 1, height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                      />
                    </View>
                  </View>

                  <If
                    when={contests().length > 0}
                    else={
                      <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
                        <EmptyState
                          icon="trophy"
                          title={t("info.board.emptyTitle")}
                          hint={t("info.board.emptyDesc")}
                          action={
                            <Btn variant="primary" size="sm" label={t("info.action.addBoardSource")} onPress={props.onOpenSourceManager} />
                          }
                        />
                      </View>
                    }
                  >
                    <If
                      when={standingsTree().length > 0}
                      else={
                        <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
                          <FilterEmpty
                            message={t("info.board.emptyFilter")}
                            onClear={() => standingsSearchQuery.set("")}
                          />
                        </View>
                      }
                    >
                      <Scroll style={{ flex: 1 }}>
                        <View style={{ padding: SPACE[8], gap: SPACE[4] }}>
                          {standingsTree().map((catGroup) => {
                            const catCollapsed = Boolean(collapsedCategories()[catGroup.category]);
                            return (
                              <View style={{ gap: SPACE[2] }}>
                                {/* Category row */}
                                <View
                                  class="hover:bg-muted/50"
                                  style={{
                                    height: CONTROL.sm,
                                    borderRadius: RADIUS.sm,
                                    paddingHorizontal: SPACE[6],
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: SPACE[6],
                                  }}
                                  onPress={() => toggleTreeCategory(catGroup.category)}
                                >
                                  <Icon
                                    name={catCollapsed ? "chevronRight" : "chevronDown"}
                                    size="sm"
                                    tone="muted-foreground"
                                  />
                                  <Text
                                    style={{
                                      fontSize: FONT_SIZE.caption,
                                      fontWeight: FONT_WEIGHT.semibold,
                                      flex: 1,
                                      numberOfLines: 1,
                                      textOverflow: "ellipsis",
                                    }}
                                    class="text-foreground"
                                  >
                                    {boardCategoryLabel(catGroup.category)}
                                  </Text>
                                  <Text
                                    style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }}
                                    class="text-muted-foreground"
                                  >
                                    {String(catGroup.count)}
                                  </Text>
                                </View>

                                {!catCollapsed ? (
                                  <View style={{ paddingLeft: SPACE[12], gap: SPACE[2] }}>
                                    {catGroup.years.map((yrGroup) => {
                                      const yrKey = `${catGroup.category}:${yrGroup.year ?? "none"}`;
                                      const yrCollapsed = Boolean(collapsedYears()[yrKey]);
                                      return (
                                        <View style={{ gap: SPACE[2] }}>
                                          <View
                                            class="hover:bg-muted/50"
                                            style={{
                                              height: CONTROL.sm,
                                              borderRadius: RADIUS.sm,
                                              paddingHorizontal: SPACE[6],
                                              flexDirection: "row",
                                              alignItems: "center",
                                              gap: SPACE[6],
                                            }}
                                            onPress={() => toggleTreeYear(catGroup.category, yrGroup.year)}
                                          >
                                            <Icon
                                              name={yrCollapsed ? "chevronRight" : "chevronDown"}
                                              size="sm"
                                              tone="muted-foreground"
                                            />
                                            <Text
                                              style={{
                                                fontSize: FONT_SIZE.caption,
                                                fontVariant: ["tabular-nums"],
                                                flex: 1,
                                                numberOfLines: 1,
                                                textOverflow: "ellipsis",
                                              }}
                                              class="text-secondary-foreground"
                                            >
                                              {yrGroup.year != null ? String(yrGroup.year) : t("info.board.cat.custom")}
                                            </Text>
                                            <Text
                                              style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }}
                                              class="text-muted-foreground"
                                            >
                                              {String(yrGroup.count)}
                                            </Text>
                                          </View>

                                          {!yrCollapsed ? (
                                            <View style={{ paddingLeft: SPACE[12], gap: SPACE[2] }}>
                                              {yrGroup.contests.map((c) => {
                                                const active = selectedStandingsContestId() === c.id;
                                                return (
                                                  <View
                                                    testID={`board-contest-item-${c.id}`}
                                                    class={active ? "bg-accent" : "hover:bg-muted/50"}
                                                    style={{
                                                      height: CONTROL.md,
                                                      borderRadius: RADIUS.sm,
                                                      paddingHorizontal: SPACE[8],
                                                      flexDirection: "row",
                                                      alignItems: "center",
                                                      gap: SPACE[6],
                                                    }}
                                                    onPress={() => {
                                                      selectedStandingsContestId.set(c.id);
                                                      timelineTeam.set(null);
                                                      groupFilter.set(null);
                                                    }}
                                                  >
                                                    <TruncText
                                                      style={{
                                                        fontSize: FONT_SIZE.caption,
                                                        lineHeight: LINE_HEIGHT.caption,
                                                        fontWeight: active ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                                        flex: 1,
                                                        numberOfLines: 1,
                                                        textOverflow: "ellipsis",
                                                      }}
                                                      class="text-foreground"
                                                    >
                                                      {c.title}
                                                    </TruncText>
                                                  </View>
                                                );
                                              })}
                                            </View>
                                          ) : null}
                                        </View>
                                      );
                                    })}
                                  </View>
                                ) : null}
                              </View>
                            );
                          })}
                        </View>
                      </Scroll>
                    </If>
                  </If>
                </View>
              </Sidebar>

              {/* Right Standings Content Pane */}
              <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column" }}>
                <If
                  when={Boolean(selectedStandingsContest())}
                  else={
                    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE[24] }}>
                      <Text style={TYPE.body} class="text-muted-foreground">
                        {t("info.board.emptySelect")}
                      </Text>
                    </View>
                  }
                >
                  {/* Contest Header + Medal Lines + Standings Toolbar */}
                  <View
                    class="border-b border-border"
                    style={{ paddingHorizontal: SPACE[16], paddingVertical: SPACE[12], gap: SPACE[8], flexShrink: 0 }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
                      <View style={{ flex: 1, minWidth: 0, gap: SPACE[4] }}>
                        <TruncText
                          style={{
                            fontSize: FONT_SIZE.title,
                            lineHeight: LINE_HEIGHT.title,
                            fontWeight: FONT_WEIGHT.semibold,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                          class="text-foreground"
                        >
                          {selectedStandingsContest()?.title ?? ""}
                        </TruncText>

                        {/* Stats & Medal cutoff lines (spaced cleanly, NO `·` or `|`) */}
                        <If when={Boolean(standings())}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], flexWrap: "wrap" }}>
                            <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                              {t("info.board.teamsCount", { count: standings()!.total_teams })}
                            </Text>
                            {(standings()!.organization_count ?? 0) > 0 ? (
                              <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                                {t("info.board.orgsCount", { count: standings()!.organization_count ?? 0 })}
                              </Text>
                            ) : null}
                            {(["gold", "silver", "bronze"] as const).map((tier) => {
                              const line = standings()!.medal_lines[tier];
                              if (!line) return null;
                              const style = medalAccentStyle(tier);
                              return (
                                <View
                                  style={{
                                    flexDirection: "row",
                                    alignItems: "center",
                                    gap: SPACE[4],
                                    paddingVertical: SPACE[2],
                                    paddingHorizontal: SPACE[6],
                                    borderRadius: RADIUS.xs,
                                    backgroundColor: style?.bg,
                                  }}
                                >
                                  <Text
                                    style={{
                                      fontSize: FONT_SIZE.micro,
                                      fontWeight: FONT_WEIGHT.semibold,
                                      color: style?.fg,
                                      numberOfLines: 1,
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {t("info.board.medalLine", { medal: medalLabel(tier) })}
                                  </Text>
                                  <Text
                                    style={{
                                      fontSize: FONT_SIZE.micro,
                                      fontVariant: ["tabular-nums"],
                                      color: style?.fg,
                                      numberOfLines: 1,
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {`#${line.cutoff_rank} (${line.solved}/${line.penalty_minutes})`}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                        </If>
                      </View>
                    </View>

                    {/* Standings Filter Controls */}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
                      <View
                        class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                        style={{
                          width: 200,
                          height: CONTROL.sm,
                          borderRadius: RADIUS.sm,
                          paddingHorizontal: SPACE[8],
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[6],
                        }}
                      >
                        <Icon name="search" size="sm" tone="muted-foreground" />
                        <Input
                          testID="board-team-search"
                          value={teamQuery()}
                          placeholder={t("info.board.teamSearchPlaceholder")}
                          onChange={(e) => teamQuery.set(e.value)}
                          class="bg-transparent text-foreground placeholder:text-muted-foreground"
                          style={{ flex: 1, height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                        />
                      </View>

                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                        <Text style={TYPE.caption} class="text-secondary-foreground">
                          {t("info.board.officialOnly")}
                        </Text>
                        <Switch
                          testID="board-official-only-toggle"
                          checked={officialOnly()}
                          onChange={(e) => officialOnly.set(e.checked)}
                          trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                          thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
                        />
                      </View>

                      {groupMenuEntries().length > 1 ? (
                        <AppMenu
                          entries={groupMenuEntries()}
                          minWidth={140}
                          onSelect={(id) => groupFilter.set(id === "__all__" ? null : id)}
                          trigger={
                            <Btn
                              testID="board-group-filter"
                              size="sm"
                              variant="outline"
                              icon="chevronDown"
                              label={
                                groupFilter()
                                  ? (selectedStandingsContest()?.meta.groups?.[groupFilter()!] ?? groupFilter()!)
                                  : t("info.board.allGroups")
                              }
                            />
                          }
                        />
                      ) : null}

                      <Segmented
                        autoWidth
                        size="sm"
                        items={[
                          { value: "original" as const, label: t("info.board.rule.original"), testID: "board-rule-original" },
                          { value: "icpc" as const, label: t("info.board.rule.icpc"), testID: "board-rule-icpc" },
                          { value: "ccpc2026" as const, label: t("info.board.rule.ccpc2026"), testID: "board-rule-ccpc2026" },
                        ]}
                        value={ruleSet()}
                        onChange={(v) => ruleSet.set(v)}
                      />

                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                        <Text style={TYPE.caption} class="text-secondary-foreground">
                          {t("info.board.freeze")}
                        </Text>
                        <Switch
                          testID="board-freeze-toggle"
                          checked={applyFreeze()}
                          onChange={(e) => applyFreeze.set(e.checked)}
                          trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
                          thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
                        />
                      </View>

                      <If when={loadingStandings()}>
                        <DelayedSpinner active size={14} />
                      </If>
                    </View>
                  </View>

                  {/* Standings Table Area */}
                  <View style={{ flex: 1, minHeight: 0 }}>
                    <If
                      when={Boolean(standings())}
                      else={
                        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE[8] }}>
                          <If when={Boolean(standingsError())}>
                            <Text style={TYPE.body} class="text-destructive">
                              {standingsError()}
                            </Text>
                            <Btn
                              size="sm"
                              variant="outline"
                              label={t("info.board.retry")}
                              onPress={() => {
                                const cid = selectedStandingsContestId();
                                if (cid) void loadStandings(cid);
                              }}
                            />
                          </If>
                          <If when={!standingsError() && loadingStandings()}>
                            <DelayedSpinner active size={18} />
                            <Text style={TYPE.caption} class="text-muted-foreground">
                              {t("info.board.loadingStandings")}
                            </Text>
                          </If>
                        </View>
                      }
                    >
                      <StandingsTable
                        standings={standings()!}
                        officialOnly={officialOnly()}
                        selectedTeamId={timelineTeam()?.team_id}
                        onSelectTeam={(row) => void openTeamTimeline(row)}
                      />
                    </If>
                  </View>

                  {/* Bottom Team Submission Timeline Drawer */}
                  <If when={Boolean(timelineTeam())}>
                    <View
                      testID="board-team-timeline-drawer"
                      class="border-t border-border bg-muted/25"
                      style={{ height: 184, flexShrink: 0, flexDirection: "column" }}
                    >
                      <View
                        class="border-b border-border"
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingHorizontal: SPACE[16],
                          paddingVertical: SPACE[6],
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flex: 1, minWidth: 0 }}>
                          <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                            {t("info.board.timelineTitle")}
                          </Text>
                          <TruncText style={{ ...TYPE.caption, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-secondary-foreground">
                            {timelineTeam()?.team_name ?? ""}
                          </TruncText>
                        </View>
                        <IconBtn
                          size="sm"
                          icon="x"
                          tone="muted-foreground"
                          tooltip={tip(t("common.close"))}
                          onPress={() => {
                            timelineTeam.set(null);
                            timelineEntries.set([]);
                          }}
                        />
                      </View>

                      <Scroll style={{ flex: 1 }}>
                        <View style={{ padding: SPACE[12], gap: SPACE[6] }}>
                          <If when={loadingTimeline()}>
                            <DelayedSpinner active size={14} />
                          </If>
                          <If when={!loadingTimeline() && timelineEntries().length === 0}>
                            <Text style={TYPE.caption} class="text-muted-foreground">
                              {t("info.board.timelineEmpty")}
                            </Text>
                          </If>
                          {timelineEntries().map((entry) => (
                            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
                              <Text
                                style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], width: 48 }}
                                class="text-muted-foreground"
                              >
                                {formatRunTimestamp(entry.timestamp_seconds)}
                              </Text>
                              <Text
                                style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, width: 28 }}
                                class="text-foreground"
                              >
                                {entry.problem_label}
                              </Text>
                              <Text
                                style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, width: 64 }}
                                class={
                                  entry.status === "AC"
                                    ? "text-primary"
                                    : entry.status === "PENDING"
                                      ? "text-secondary-foreground"
                                      : "text-destructive"
                                }
                              >
                                {entry.status}
                              </Text>
                              {entry.is_first_blood ? (
                                <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-primary">
                                  {t("info.board.firstBlood")}
                                </Text>
                              ) : null}
                            </View>
                          ))}
                        </View>
                      </Scroll>
                    </View>
                  </If>
                </If>
              </View>
            </View>
          </If>
        </View>
      }
    >
      <VpView
        sessionId={activeVpSessionId() ?? ""}
        onBack={() => {
          activeVpSessionId.set(null);
          loadDirectory();
        }}
      />
    </If>
  );
}
