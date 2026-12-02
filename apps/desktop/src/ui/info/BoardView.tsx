// Board Directory & Final Standings View (`docs/specs/info/board-vp.md` §2, §5).
// Two states:
// 1. Contest directory (left) + single-contest standings & team submission timeline (right).
//    Users can also start a spoiler-free Local VP directly from any row in the contest directory.
// 2. Active/Review Local VP (`VpView`) when `activeVpSessionId()` is set.

import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, DelayedSpinner, FOCUS_RING, IconBtn, Segmented, tip, TruncText } from "../kit";
import { EmptyState, FilterEmpty } from "../layout";
import { AppMenu, type MenuEntry } from "../Menu";
import { activeVpSessionId, bumpInfoRevision, infoRevision, preview } from "../store";
import { showToast } from "../Toast";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import {
  extractBoardCategories,
  extractBoardYears,
  filterBoardContests,
  formatClockHms,
  formatRunTimestamp,
  isVpFinished,
  parseInfoReport,
} from "./infoLogic";
import { medalAccentStyle, medalLabel, StandingsTable } from "./StandingsTable";
import { StartVpModal } from "./StartVpModal";
import type {
  BoardContestSummary,
  BoardRow,
  BoardRuleSet,
  BoardStandings,
  TeamTimelineEntry,
  VpSession,
} from "./types";
import { VpView } from "./VpView";

const SIDEBAR_WIDTH = 296;

function categoryLabel(cat: string | null | undefined): string {
  switch ((cat ?? "").toLowerCase()) {
    case "icpc":
      return t("info.board.cat.icpc");
    case "ccpc":
      return t("info.board.cat.ccpc");
    case "provincial":
      return t("info.board.cat.provincial");
    case "invitational":
      return t("info.board.cat.invitational");
    case "custom":
      return t("info.board.cat.custom");
    default:
      return cat ?? "";
  }
}

export function BoardView(props: {
  active: boolean;
  onOpenSourceManager: () => void;
  onBrowsePacks: () => void;
}) {
  const sidebarTab = signal<"contests" | "history">("contests");
  const contests = signal<BoardContestSummary[]>([]);
  const vpSessions = signal<VpSession[]>([]);

  // Directory filters
  const searchQuery = signal("");
  const yearFilter = signal<number | null>(null);
  const categoryFilter = signal<string | null>(null);

  // Selected contest standings state
  const selectedContestId = signal<string | null>(null);
  const standings = signal<BoardStandings | null>(null);
  const loadingStandings = signal(false);
  const standingsError = signal<string | null>(null);

  // Standings view controls
  const teamQuery = signal("");
  const groupFilter = signal<string | null>(null);
  const ruleSet = signal<BoardRuleSet>("original");
  const applyFreeze = signal(false);

  // Team timeline drawer
  const timelineTeam = signal<BoardRow | null>(null);
  const timelineEntries = signal<TeamTimelineEntry[]>([]);
  const loadingTimeline = signal(false);

  // Start VP modal
  const startVpContest = signal<BoardContestSummary | null>(null);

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
    const cid = selectedContestId();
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
      selectedContestId.set(imported.id);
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

  // Reload standings when selected contest or view controls change
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    if (!props.active || activeVpSessionId()) return;
    const cid = selectedContestId();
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

  const years = computed(() => extractBoardYears(contests()));
  const categories = computed(() => extractBoardCategories(contests()));
  const filteredContests = computed(() =>
    filterBoardContests(contests(), {
      query: searchQuery(),
      year: yearFilter(),
      category: categoryFilter(),
    }),
  );

  const selectedContest = computed(
    () => contests().find((c) => c.id === selectedContestId()) ?? null,
  );

  const yearMenuEntries = computed<MenuEntry[]>(() => [
    { id: "__all__", label: t("info.board.allYears"), icon: yearFilter() == null ? ("check" as const) : undefined },
    ...years().map((y) => ({
      id: String(y),
      label: String(y),
      icon: yearFilter() === y ? ("check" as const) : undefined,
    })),
  ]);

  const categoryMenuEntries = computed<MenuEntry[]>(() => [
    { id: "__all__", label: t("info.board.allCategories"), icon: !categoryFilter() ? ("check" as const) : undefined },
    ...categories().map((cat) => ({
      id: cat,
      label: categoryLabel(cat),
      icon: categoryFilter() === cat ? ("check" as const) : undefined,
    })),
  ]);

  const importMenuEntries = computed<MenuEntry[]>(() => [
    { id: "file", label: t("info.board.importFile"), icon: "fileText" },
    { id: "folder", label: t("info.board.importFolder"), icon: "folderOpen" },
  ]);

  const groupMenuEntries = computed<MenuEntry[]>(() => {
    const groups = selectedContest()?.meta.groups ?? {};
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

  // Render active VP view directly when a VP session is open
  if (activeVpSessionId()) {
    return (
      <VpView
        sessionId={activeVpSessionId()!}
        onBack={() => {
          activeVpSessionId.set(null);
          loadDirectory();
        }}
      />
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} testID="info-board-view">
      {/* Left Directory / VP History Pane */}
      <View
        class="border-r border-border bg-card"
        style={{ width: SIDEBAR_WIDTH, flexShrink: 0, flexDirection: "column", minHeight: 0 }}
      >
        {/* Mode Switcher + Import */}
        <View style={{ padding: SPACE[12], gap: SPACE[8], flexShrink: 0 }} class="border-b border-border">
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
            <Segmented
              autoWidth
              size="sm"
              items={[
                { value: "contests" as const, label: t("info.board.contestsTab"), testID: "board-sidebar-contests" },
                { value: "history" as const, label: t("info.board.vpHistory"), testID: "board-sidebar-history" },
              ]}
              value={sidebarTab()}
              onChange={(v) => sidebarTab.set(v)}
            />
            <AppMenu
              entries={importMenuEntries()}
              align="end"
              minWidth={200}
              onSelect={(id) => {
                if (id === "file") void handleImportLocal(false);
                else if (id === "folder") void handleImportLocal(true);
              }}
              trigger={
                <IconBtn
                  testID="board-import-local-btn"
                  size="sm"
                  icon="upload"
                  tone="secondary-foreground"
                  tooltip={tip(t("info.board.importLocal"))}
                />
              }
            />
          </View>

          <If when={sidebarTab() === "contests"}>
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
                testID="board-search-input"
                value={searchQuery()}
                placeholder={t("info.board.searchPlaceholder")}
                onChange={(e) => searchQuery.set(e.value)}
                class="bg-transparent text-foreground placeholder:text-muted-foreground"
                style={{ flex: 1, height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
              />
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <AppMenu
                entries={yearMenuEntries()}
                minWidth={120}
                onSelect={(id) => yearFilter.set(id === "__all__" ? null : Number.parseInt(id, 10))}
                trigger={
                  <Btn
                    testID="board-year-filter"
                    size="sm"
                    variant="outline"
                    icon="chevronDown"
                    label={yearFilter() != null ? String(yearFilter()) : t("info.board.allYears")}
                  />
                }
              />
              <AppMenu
                entries={categoryMenuEntries()}
                minWidth={132}
                onSelect={(id) => categoryFilter.set(id === "__all__" ? null : id)}
                trigger={
                  <Btn
                    testID="board-category-filter"
                    size="sm"
                    variant="outline"
                    icon="chevronDown"
                    label={categoryFilter() ? categoryLabel(categoryFilter()) : t("info.board.allCategories")}
                  />
                }
              />
            </View>
          </If>
        </View>

        {/* Contests List */}
        <If when={sidebarTab() === "contests"}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If
              when={contests().length > 0}
              else={
                <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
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
              <If
                when={filteredContests().length > 0}
                else={
                  <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
                    <FilterEmpty
                      message={t("info.board.emptyFilter")}
                      onClear={() => {
                        searchQuery.set("");
                        yearFilter.set(null);
                        categoryFilter.set(null);
                      }}
                    />
                  </View>
                }
              >
                <Scroll style={{ flex: 1 }}>
                  <View style={{ padding: SPACE[8], gap: SPACE[4] }}>
                    {filteredContests().map((c) => {
                      const active = selectedContestId() === c.id;
                      return (
                        <View
                          testID={`board-contest-item-${c.id}`}
                          class={active ? "bg-accent" : "hover:bg-muted/50"}
                          style={{
                            borderRadius: RADIUS.sm,
                            paddingHorizontal: SPACE[12],
                            paddingVertical: SPACE[8],
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE[8],
                          }}
                          onPress={() => {
                            selectedContestId.set(c.id);
                            timelineTeam.set(null);
                            groupFilter.set(null);
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: SPACE[4] }}>
                            <TruncText
                              style={{
                                fontSize: FONT_SIZE.caption,
                                lineHeight: LINE_HEIGHT.caption,
                                fontWeight: active ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                                numberOfLines: 2,
                                textOverflow: "ellipsis",
                              }}
                              class="text-foreground"
                            >
                              {c.title}
                            </TruncText>
                            {/* Spaced metadata (never concatenated with `·` or `|`) */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
                              {c.year != null ? (
                                <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                                  {String(c.year)}
                                </Text>
                              ) : null}
                              {c.category ? (
                                <Text style={{ fontSize: FONT_SIZE.micro }} class="text-muted-foreground">
                                  {categoryLabel(c.category)}
                                </Text>
                              ) : null}
                              {c.problem_count > 0 ? (
                                <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                                  {t("info.board.problemsCount", { count: c.problem_count })}
                                </Text>
                              ) : null}
                              {c.is_cached ? (
                                <Text style={{ fontSize: FONT_SIZE.micro }} class="text-primary">
                                  {t("info.board.cached")}
                                </Text>
                              ) : null}
                            </View>
                          </View>

                          {/* Direct spoiler-free Start VP button */}
                          <IconBtn
                            testID={`board-direct-vp-${c.id}`}
                            size="sm"
                            icon="play"
                            tone="primary"
                            tooltip={tip(t("info.board.startVpDirect"))}
                            onPress={() => startVpContest.set(c)}
                          />
                        </View>
                      );
                    })}
                  </View>
                </Scroll>
              </If>
            </If>
          </View>
        </If>

        {/* VP History List */}
        <If when={sidebarTab() === "history"}>
          <View style={{ flex: 1, minHeight: 0 }}>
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
                <View style={{ padding: SPACE[8], gap: SPACE[4] }}>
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

      {/* Right Standings Pane */}
      <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column" }}>
        <If
          when={Boolean(selectedContest())}
          else={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE[24] }}>
              <Text style={TYPE.body} class="text-muted-foreground">
                {t("info.board.emptySelect")}
              </Text>
            </View>
          }
        >
          {/* Contest Header + Medal Lines + Start VP */}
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
                  {selectedContest()?.title ?? ""}
                </TruncText>

                {/* Medal lines & team count (spaced cleanly, NO `·` or `|`) */}
                <If when={Boolean(standings())}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], flexWrap: "wrap" }}>
                    <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                      {t("info.board.teamsCount", { count: standings()!.total_teams })}
                    </Text>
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

              <Btn
                testID="board-start-vp-btn"
                variant="primary"
                icon="play"
                label={t("info.board.startVp")}
                onPress={() => {
                  const c = selectedContest();
                  if (c) startVpContest.set(c);
                }}
              />
            </View>

            {/* Standings Filter Controls */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{
                  width: 210,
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
                          ? (selectedContest()?.meta.groups?.[groupFilter()!] ?? groupFilter()!)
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
                        const cid = selectedContestId();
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
                    <View
                      style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}
                    >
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

      <StartVpModal
        open={Boolean(startVpContest())}
        contest={startVpContest()}
        onClose={() => startVpContest.set(null)}
        onStarted={(session) => {
          startVpContest.set(null);
          activeVpSessionId.set(session.id);
          loadDirectory();
        }}
      />
    </View>
  );
}
