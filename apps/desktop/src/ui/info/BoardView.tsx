// The board space (`docs/specs/info/board-vp.md` §2): one contest picker for both a VP and the
// final standings.
// - Left: a searchable list with a category menu (incl. 「我的 VP」), grouped by year under sticky
//   headers, newest first; a warmup is folded under its contest. A running VP adds a 「继续」 row.
// - Right: the selected contest's spoiler-free facts with 「开始 VP」 (options in a menu next to it)
//   and 「查看终榜」, then this contest's past VPs. Standings only load after 「查看终榜」.
// - Standings: the shared table; pressing a team opens its submission timeline in a right drawer.
// - A VP (`activeVpSessionId`) takes the whole space (`VpView`).

import { colorScheme, computed, effect, Scroll, signal, Text, View, type JSX } from "nsh";
import { Input } from "nsh/base";
import { locale, t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, DelayedSpinner, FOCUS_RING, IconBtn, Segmented, tip, TruncText } from "../kit";
import { EmptyState, FilterEmpty, Sidebar, SidebarToggle } from "../layout";
import { AppMenu, type MenuEntry } from "../Menu";
import { activeVpSessionId, boardFocusContestId, infoRevision, preview } from "../store";
import { showToast } from "../Toast";
import { colorTransition, CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TOOLBAR, TYPE } from "../tokens";
import {
  boardDisplayTitle,
  buildBoardCategoryBuckets,
  formatClockHms,
  formatContestDate,
  formatContestDuration,
  formatContestMonthDay,
  formatRunTimestamp,
  groupBoardEntriesByYear,
  isVpFinished,
  normalizeBoardCategory,
  pairBoardWarmups,
  parseInfoReport,
  filterBoardContests,
  type BoardListEntry,
} from "./infoLogic";
import { isPodiumMedal, medalAccentStyle, medalLabel, StandingsTable, standingsCellPalette } from "./StandingsTable";
import type { BoardContestSummary, BoardRow, BoardRuleSet, BoardStandings, TeamTimelineEntry, VpSession } from "./types";
import { VpView } from "./VpView";

const MINE = "__mine__";
const TIMELINE_DRAWER_W = 280;
const DETAIL_MAX_W = 560;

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

function Fact(props: { label: string; children: JSX.Element }) {
  return (
    <View style={{ gap: SPACE[2] }}>
      <Text style={{ ...TYPE.caption, numberOfLines: 1 }} class="text-muted-foreground">
        {props.label}
      </Text>
      {props.children}
    </View>
  );
}

function sessionSummary(s: VpSession): string {
  if (!isVpFinished(s)) return `${t("info.vp.status.running")} ${formatClockHms(s.elapsed_seconds)}`;
  const parts = [s.final_rank != null ? `#${s.final_rank}` : "", t("info.vp.review.solvedCount", { count: s.solved_count })];
  return parts.filter(Boolean).join("  ");
}

export function BoardView(props: { active: boolean; onOpenSourceManager: () => void; onBrowsePacks: () => void }) {
  const contests = signal<BoardContestSummary[]>([]);
  const sessions = signal<VpSession[]>([]);

  const query = signal("");
  const category = signal<string | null>(null);
  const selectedId = signal<string | null>(null);
  const showWarmup = signal(false);
  const listOpen = signal(true);

  const applyFreeze = signal(true);
  const ruleSet = signal<BoardRuleSet>("original");
  const starting = signal(false);

  // Standings (only after 「查看终榜」)
  const standingsOpen = signal(false);
  const standings = signal<BoardStandings | null>(null);
  const loadingStandings = signal(false);
  const standingsError = signal<string | null>(null);
  const teamQuery = signal("");
  const officialOnly = signal(false);
  const timelineTeam = signal<BoardRow | null>(null);
  const timelineEntries = signal<TeamTimelineEntry[]>([]);
  let standingsSeq = 0;
  let timelineSeq = 0;

  function loadDirectory() {
    contests.set(parseInfoReport<BoardContestSummary[]>(preview.infoListBoards(null, null, null, null, false, 2000, 0), []));
    sessions.set(parseInfoReport<VpSession[]>(preview.infoListVpSessions(null, 200), []));
  }

  effect(() => {
    if (!props.active) return;
    void infoRevision();
    loadDirectory();
  });

  // ── Derived list ───────────────────────────────────────────────────────────
  const sessionContestIds = computed(() => new Set(sessions().map((s) => s.contest_id)));
  const entries = computed(() => pairBoardWarmups(contests()));
  const searchMatches = computed(() => {
    const q = query().trim();
    if (!q) return entries();
    const hits = new Set(filterBoardContests(contests(), { query: q }).map((c) => c.id));
    return entries().filter((e) => hits.has(e.contest.id) || (e.warmup && hits.has(e.warmup.id)));
  });
  const isMine = (e: BoardListEntry) => sessionContestIds().has(e.contest.id) || Boolean(e.warmup && sessionContestIds().has(e.warmup.id));
  const visibleEntries = computed(() => {
    const cat = category();
    if (cat === MINE) return searchMatches().filter(isMine);
    if (cat) return searchMatches().filter((e) => normalizeBoardCategory(e.contest.category) === cat);
    return searchMatches();
  });
  const sections = computed(() => groupBoardEntriesByYear(visibleEntries()));

  const categoryEntries = computed<MenuEntry[]>(() => {
    const buckets = buildBoardCategoryBuckets(searchMatches().map((e) => e.contest));
    const mineCount = searchMatches().filter(isMine).length;
    return [
      { id: "__all__", label: t("info.board.allCategories"), checked: category() === null, note: String(searchMatches().length) },
      ...buckets.map((b): MenuEntry => ({ id: b.key, label: boardCategoryLabel(b.key), checked: category() === b.key, note: String(b.count) })),
      ...(mineCount > 0 || category() === MINE
        ? ([{ separator: true, id: "sep" }, { id: MINE, label: t("info.board.mine"), checked: category() === MINE, note: String(mineCount) }] as MenuEntry[])
        : []),
    ];
  });
  const categoryLabel = () => (category() === MINE ? t("info.board.mine") : category() ? boardCategoryLabel(category()) : t("info.board.allCategories"));

  const selectedEntry = computed(() => entries().find((e) => e.contest.id === selectedId()) ?? null);
  const selectedContest = computed(() => {
    const e = selectedEntry();
    if (!e) return null;
    return showWarmup() && e.warmup ? e.warmup : e.contest;
  });

  // Keep a valid selection: the first visible contest when the current one is filtered away.
  effect(() => {
    const list = visibleEntries();
    const cur = selectedId();
    if (list.length === 0) return;
    if (!cur || !list.some((e) => e.contest.id === cur)) selectedId.set(list[0].contest.id);
  });

  // A fresh local import selects itself.
  effect(() => {
    const focus = boardFocusContestId();
    if (!focus) return;
    const hit = entries().find((e) => e.contest.id === focus || e.warmup?.id === focus);
    if (!hit) return;
    query.set("");
    category.set(null);
    selectedId.set(hit.contest.id);
    showWarmup.set(hit.warmup?.id === focus);
    boardFocusContestId.set(null);
  });

  function selectEntry(id: string) {
    if (selectedId() === id) return;
    selectedId.set(id);
    showWarmup.set(false);
    closeStandings();
  }

  const runningSession = computed(() => sessions().find((s) => !isVpFinished(s)) ?? null);
  const contestSessions = computed(() => {
    const c = selectedContest();
    return c ? sessions().filter((s) => s.contest_id === c.id) : [];
  });
  const runningForSelected = computed(() => contestSessions().find((s) => !isVpFinished(s)) ?? null);

  function defaultTeamName(): string {
    return sessions()[0]?.team_name?.trim() || t("info.vp.defaultTeam");
  }

  function handleStartVp() {
    const contest = selectedContest();
    if (!contest || starting()) return;
    const running = runningForSelected();
    if (running) {
      activeVpSessionId.set(running.id);
      return;
    }
    starting.set(true);
    try {
      const payload = { contest_id: contest.id, team_name: defaultTeamName(), apply_freeze: applyFreeze(), rule_set: ruleSet() };
      const res = preview.infoStartVp(JSON.stringify(payload));
      const session = res.ok ? parseInfoReport<VpSession | null>(res, null) : null;
      if (!session) {
        showToast({ tone: "issues", text: res.error ?? t("info.board.standingsError") });
        return;
      }
      loadDirectory();
      activeVpSessionId.set(session.id);
    } finally {
      starting.set(false);
    }
  }

  function handleDeleteSession(id: string) {
    const res = preview.infoDeleteVpSession(id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.deleteSession") });
      return;
    }
    loadDirectory();
  }

  const vpOptionEntries = computed<MenuEntry[]>(() => [
    { id: "freeze", label: t("info.board.freezeOption"), checked: applyFreeze() },
    { separator: true, id: "sep" },
    { id: "rule:original", label: t("info.board.rule.original"), checked: ruleSet() === "original" },
    { id: "rule:icpc", label: t("info.board.rule.icpcFull"), checked: ruleSet() === "icpc" },
    { id: "rule:ccpc2026", label: t("info.board.rule.ccpc2026"), checked: ruleSet() === "ccpc2026" },
  ]);

  // ── Standings ──────────────────────────────────────────────────────────────
  async function loadStandings(contestId: string) {
    const seq = ++standingsSeq;
    loadingStandings.set(true);
    standingsError.set(null);
    try {
      const q = teamQuery().trim() || null;
      const res = await preview.infoGetBoardStandingsAsync(contestId, null, false, "original", null, q, q);
      if (seq !== standingsSeq) return;
      if (!res.ok) {
        standingsError.set(res.error ?? t("info.board.standingsError"));
        return;
      }
      standings.set(parseInfoReport<BoardStandings | null>(res, null));
    } finally {
      if (seq === standingsSeq) loadingStandings.set(false);
    }
  }

  function closeStandings() {
    standingsOpen.set(false);
    standings.set(null);
    standingsError.set(null);
    teamQuery.set("");
    timelineTeam.set(null);
    timelineEntries.set([]);
    listOpen.set(true);
  }

  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    if (!props.active || !standingsOpen()) return;
    const cid = selectedContest()?.id;
    void teamQuery();
    if (!cid) return;
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => void loadStandings(cid), standings() ? 80 : 0);
  });

  async function toggleTimeline(row: BoardRow) {
    const cid = selectedContest()?.id;
    if (!cid) return;
    if (timelineTeam()?.team_id === row.team_id) {
      timelineTeam.set(null);
      timelineEntries.set([]);
      return;
    }
    timelineTeam.set(row);
    timelineEntries.set([]);
    const seq = ++timelineSeq;
    const res = await preview.infoGetBoardTeamTimelineAsync(cid, row.team_id, null, false);
    if (seq !== timelineSeq) return;
    timelineEntries.set(parseInfoReport<TeamTimelineEntry[]>(res, []));
  }

  const firstBlood = () =>
    standingsCellPalette({ problem_index: 0, status: "first_blood", attempts: 1, pending_attempts: 0, is_first_blood: true }, colorScheme() === "dark");

  // ── Views ──────────────────────────────────────────────────────────────────
  function ContestRow(p: { entry: BoardListEntry }) {
    const active = () => selectedId() === p.entry.contest.id;
    return (
      <View
        testID={`board-contest-${p.entry.contest.id}`}
        class={active() ? `bg-accent ${FOCUS_RING}` : `hover:bg-muted ${FOCUS_RING}`}
        onPress={() => selectEntry(p.entry.contest.id)}
        style={{ flexDirection: "row", alignItems: "flex-start", gap: SPACE[8], paddingHorizontal: SPACE[8], paddingVertical: SPACE[8], borderRadius: RADIUS.sm, ...colorTransition() }}
      >
        <TruncText
          label={p.entry.contest.title}
          style={{ flex: 1, minWidth: 0, fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, numberOfLines: 2, textOverflow: "ellipsis" }}
          class={active() ? "text-foreground" : "text-secondary-foreground"}
        >
          {boardDisplayTitle(p.entry.contest.title)}
        </TruncText>
        <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.body, fontVariant: ["tabular-nums"], flexShrink: 0 }} class="text-muted-foreground">
          {formatContestMonthDay(p.entry.contest.start_time)}
        </Text>
      </View>
    );
  }

  const picker = (
    <Sidebar open={listOpen()} width="wide" testID="board-picker">
      <View style={{ flex: 1, minHeight: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], padding: SPACE[8], flexShrink: 0 }}>
          <View
            class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
            style={{ flex: 1, minWidth: 0, height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], flexDirection: "row", alignItems: "center", gap: SPACE[6] }}
          >
            <Icon name="search" size="sm" tone="muted-foreground" />
            <Input
              testID="board-search-input"
              value={query()}
              placeholder={t("info.board.searchPlaceholder")}
              onChange={(e) => query.set(e.value)}
              class="bg-transparent text-foreground placeholder:text-muted-foreground"
              style={{ flex: 1, height: CONTROL.md - 4, fontSize: FONT_SIZE.body }}
            />
          </View>
          <AppMenu
            entries={categoryEntries()}
            align="end"
            minWidth={180}
            onSelect={(id) => category.set(id === "__all__" ? null : id)}
            trigger={
              <Btn
                testID="board-category-menu"
                variant="ghost"
                label={categoryLabel()}
                style={{ maxWidth: 112, paddingRight: SPACE[6] }}
                textStyle={{ flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" }}
              >
                <Icon name="chevronDown" size="sm" tone="muted-foreground" />
              </Btn>
            }
          />
        </View>

        <If when={Boolean(runningSession())}>
          <View style={{ paddingHorizontal: SPACE[8], paddingBottom: SPACE[8], flexShrink: 0 }}>
            <View
              testID="board-continue-vp"
              class={`hover:bg-muted ${FOCUS_RING}`}
              onPress={() => activeVpSessionId.set(runningSession()!.id)}
              tooltip={tip(runningSession()?.contest_title ?? "")}
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], height: CONTROL.lg, paddingHorizontal: SPACE[8], borderRadius: RADIUS.sm, ...colorTransition() }}
            >
              <Icon name="play" size="sm" tone="primary" />
              <Text style={{ flex: 1, minWidth: 0, fontSize: FONT_SIZE.body, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-foreground">
                {t("info.board.resumeVp")}
              </Text>
              <Text style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], flexShrink: 0 }} class="text-muted-foreground">
                {formatClockHms(runningSession()?.elapsed_seconds ?? 0)}
              </Text>
            </View>
          </View>
        </If>

        <View class="border-t border-border" style={{ flex: 1, minHeight: 0 }}>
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
              when={sections().length > 0}
              else={
                <View style={{ flex: 1, padding: SPACE[16], justifyContent: "center" }}>
                  <FilterEmpty
                    message={t("info.board.emptyFilter")}
                    onClear={() => {
                      query.set("");
                      category.set(null);
                    }}
                  />
                </View>
              }
            >
              <Scroll style={{ flex: 1 }} testID="board-contest-list">
                <View style={{ paddingHorizontal: SPACE[8], paddingBottom: SPACE[8] }}>
                  {sections().map((section) => (
                    <View>
                      <View
                        class="bg-card"
                        style={{ position: "sticky", top: 0, zIndex: 1, height: CONTROL.md, justifyContent: "flex-end", paddingHorizontal: SPACE[8], paddingBottom: SPACE[4] }}
                      >
                        <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                          {section.year != null ? String(section.year) : t("info.board.undated")}
                        </Text>
                      </View>
                      <View style={{ gap: SPACE[4] }}>
                        {section.entries.map((e) => (
                          <ContestRow entry={e} />
                        ))}
                      </View>
                    </View>
                  ))}
                </View>
              </Scroll>
            </If>
          </If>
        </View>
      </View>
    </Sidebar>
  );

  const detail = (
    <If
      when={Boolean(selectedContest())}
      else={
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: SPACE[24] }}>
          <Text style={TYPE.body} class="text-muted-foreground">
            {contests().length > 0 ? t("info.board.selectPrompt") : ""}
          </Text>
        </View>
      }
    >
      <Scroll style={{ flex: 1 }} testID="board-detail">
        <View style={{ padding: SPACE[24], gap: SPACE[20], maxWidth: DETAIL_MAX_W }}>
          <Text testID="board-detail-title" style={{ ...TYPE.title }} class="text-foreground">
            {selectedContest()?.title ?? ""}
          </Text>

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[24] }}>
            <If when={Boolean(selectedContest()?.start_time)}>
              <Fact label={t("info.board.overview.date")}>
                <Text style={{ ...TYPE.body, fontVariant: ["tabular-nums"] }} class="text-foreground">
                  {formatContestDate(selectedContest()?.start_time)}
                </Text>
              </Fact>
            </If>
            <Fact label={t("info.board.overview.duration")}>
              <Text style={{ ...TYPE.body, fontVariant: ["tabular-nums"] }} class="text-foreground">
                {formatContestDuration(selectedContest()?.duration_seconds ?? 18000, locale())}
              </Text>
            </Fact>
            <If when={(selectedContest()?.problem_count ?? 0) > 0}>
              <Fact label={t("info.board.overview.problems")}>
                <Text style={{ ...TYPE.body, fontVariant: ["tabular-nums"] }} class="text-foreground">
                  {t("info.board.problemsCount", { count: selectedContest()?.problem_count ?? 0 })}
                </Text>
              </Fact>
            </If>
            <If when={Boolean(selectedContest()?.meta.medals)}>
              <Fact label={t("info.board.overview.medals")}>
                <View style={{ flexDirection: "row", gap: SPACE[12] }}>
                  {(["gold", "silver", "bronze"] as const).map((tier) => {
                    const m = selectedContest()!.meta.medals!;
                    const val = m.mode === "count" ? String(m[tier]) : `${Math.round(m[tier] * 100)}%`;
                    return (
                      <Text style={{ ...TYPE.body, fontVariant: ["tabular-nums"], color: medalAccentStyle(tier)?.fg }}>
                        {`${medalLabel(tier)} ${val}`}
                      </Text>
                    );
                  })}
                </View>
              </Fact>
            </If>
            <If when={Boolean(selectedEntry()?.warmup)}>
              <Fact label={t("info.board.overview.round")}>
                <Segmented
                  autoWidth
                  size="sm"
                  items={[
                    { value: "formal" as const, label: t("info.board.formal"), testID: "board-show-formal" },
                    { value: "warmup" as const, label: t("info.board.warmup"), testID: "board-show-warmup" },
                  ]}
                  value={showWarmup() ? "warmup" : "formal"}
                  onChange={(v) => {
                    showWarmup.set(v === "warmup");
                    closeStandings();
                  }}
                />
              </Fact>
            </If>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
            <Btn
              testID="board-start-vp"
              variant="primary"
              icon="play"
              label={runningForSelected() ? t("info.board.resumeVp") : t("info.board.startVp")}
              disabled={starting()}
              onPress={handleStartVp}
            />
            <If when={!runningForSelected()}>
              <AppMenu
                entries={vpOptionEntries()}
                stayOpen
                minWidth={200}
                onSelect={(id) => {
                  if (id === "freeze") applyFreeze.set(!applyFreeze());
                  else if (id.startsWith("rule:")) ruleSet.set(id.slice(5) as BoardRuleSet);
                }}
                trigger={
                  <Btn testID="board-vp-options" variant="ghost" label={t("info.board.vpOptions")} style={{ paddingRight: SPACE[6] }} textStyle={{ numberOfLines: 1 }}>
                    <Icon name="chevronDown" size="sm" tone="muted-foreground" />
                  </Btn>
                }
              />
            </If>
            <Btn
              testID="board-view-standings"
              variant="outline"
              label={t("info.board.viewStandings")}
              onPress={() => {
                standingsOpen.set(true);
                listOpen.set(false);
              }}
            />
          </View>

          <If when={contestSessions().length > 0}>
            <View style={{ gap: SPACE[4] }} testID="board-contest-sessions">
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-muted-foreground">
                {t("info.board.mine")}
              </Text>
              {contestSessions().map((s) => (
                <View
                  testID={`board-session-${s.id}`}
                  class={`hover:bg-muted ${FOCUS_RING}`}
                  onPress={() => activeVpSessionId.set(s.id)}
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], height: CONTROL.lg, paddingLeft: SPACE[8], paddingRight: SPACE[4], borderRadius: RADIUS.sm, ...colorTransition() }}
                >
                  <Text style={{ ...TYPE.body, fontVariant: ["tabular-nums"], width: 92, numberOfLines: 1 }} class="text-secondary-foreground">
                    {formatContestDate(s.started_at)}
                  </Text>
                  <TruncText style={{ flex: 1, minWidth: 0, fontSize: FONT_SIZE.body, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-foreground">
                    {s.team_name}
                  </TruncText>
                  {isVpFinished(s) && isPodiumMedal(s.final_medal) ? (
                    <Text style={{ ...TYPE.body, color: medalAccentStyle(s.final_medal)?.fg, numberOfLines: 1 }}>{medalLabel(s.final_medal)}</Text>
                  ) : null}
                  <Text
                    style={{ ...TYPE.body, fontVariant: ["tabular-nums"], numberOfLines: 1 }}
                    class={isVpFinished(s) ? "text-secondary-foreground" : "text-primary"}
                  >
                    {sessionSummary(s)}
                  </Text>
                  <IconBtn size="sm" icon="trash" tone="muted-foreground" tooltip={tip(t("info.vp.deleteSession"))} onPress={() => handleDeleteSession(s.id)} />
                </View>
              ))}
            </View>
          </If>
        </View>
      </Scroll>
    </If>
  );

  const standingsPane = (
    <View style={{ flex: 1, minWidth: 0, minHeight: 0 }} testID="board-standings">
      <View class="border-b border-border" style={{ height: TOOLBAR, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: SPACE[8], paddingHorizontal: SPACE[12] }}>
        <SidebarToggle testID="board-list-toggle" open={listOpen()} onToggle={() => listOpen.set(!listOpen())} />
        <IconBtn testID="board-standings-back" icon="arrowLeft" tooltip={tip(t("info.vp.backToBoards"))} onPress={closeStandings} />
        <TruncText
          style={{ flex: 1, minWidth: 0, fontSize: FONT_SIZE.body, lineHeight: LINE_HEIGHT.body, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }}
          class="text-foreground"
        >
          {selectedContest()?.title ?? ""}
        </TruncText>
      </View>
      <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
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
                      const cid = selectedContest()?.id;
                      if (cid) void loadStandings(cid);
                    }}
                  />
                </If>
                <If when={!standingsError()}>
                  <DelayedSpinner active={loadingStandings()} size={18} />
                </If>
              </View>
            }
          >
            <StandingsTable
              standings={standings()!}
              officialOnly={officialOnly()}
              onOfficialOnlyChange={(v) => officialOnly.set(v)}
              teamQuery={teamQuery()}
              onTeamQueryChange={(v) => teamQuery.set(v)}
              loading={loadingStandings()}
              selectedTeamId={timelineTeam()?.team_id}
              onSelectTeam={(row) => void toggleTimeline(row)}
            />
          </If>
        </View>

        <If when={Boolean(timelineTeam())}>
          <View testID="board-team-timeline-drawer" class="border-l border-border bg-card" style={{ width: TIMELINE_DRAWER_W, flexShrink: 0 }}>
            <View class="border-b border-border" style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], padding: SPACE[12] }}>
              <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
                <TruncText style={{ fontSize: FONT_SIZE.body, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-foreground">
                  {timelineTeam()?.team_name ?? ""}
                </TruncText>
                <TruncText style={{ fontSize: FONT_SIZE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                  {timelineTeam()?.organization ?? ""}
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
              <View style={{ padding: SPACE[12], gap: SPACE[2] }}>
                {timelineEntries().map((entry) => (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], height: CONTROL.md }}>
                    <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], width: 40, textAlign: "right" }} class="text-muted-foreground">
                      {formatRunTimestamp(entry.timestamp_seconds)}
                    </Text>
                    <Text style={{ ...TYPE.body, fontWeight: FONT_WEIGHT.semibold, width: 24 }} class="text-foreground">
                      {entry.problem_label}
                    </Text>
                    <Text
                      style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1 }}
                      class={entry.status === "AC" ? "text-primary" : entry.status === "PENDING" ? "text-secondary-foreground" : "text-destructive"}
                    >
                      {entry.status}
                    </Text>
                    {entry.is_first_blood ? (
                      <View style={{ paddingHorizontal: SPACE[6], borderRadius: RADIUS.xs, backgroundColor: firstBlood().bg }}>
                        <Text style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro + SPACE[4], fontWeight: FONT_WEIGHT.semibold, color: firstBlood().fg, numberOfLines: 1 }}>
                          {t("info.board.firstBlood")}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            </Scroll>
          </View>
        </If>
      </View>
    </View>
  );

  return (
    <If
      when={Boolean(activeVpSessionId())}
      else={
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }} testID="info-board-view">
          {picker}
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <If when={standingsOpen()} else={detail}>
              {standingsPane}
            </If>
          </View>
        </View>
      }
    >
      <VpView
        sessionId={activeVpSessionId() ?? ""}
        active={props.active}
        onBack={() => {
          activeVpSessionId.set(null);
          loadDirectory();
        }}
      />
    </If>
  );
}
