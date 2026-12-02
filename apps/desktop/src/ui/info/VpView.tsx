// Local Virtual Participation (VP) focus workspace & post-contest review (`docs/specs/info/board-vp.md` §5).
// - Active VP (`ended_at == null`): strict anti-spoiler mode; monotonic countdown timer with pause/resume,
//   replay speed (1x/2x/5x/10x), manual +/-5m time offset, pinned virtual rank & medal delta,
//   OJ auto-sync (60s interval + manual refresh), quick A-M scoring bar (+AC/+WA/other + edit/delete runs).
// - Post-VP Review (`ended_at != null`): auto-unfrozen final rank/medal, recommended upsolve order,
//   editable Markdown review notes, and one-click sync to active workspace `training/logs.jsonl`.

import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, createTransientFlag, DelayedSpinner, FOCUS_RING, IconBtn, tip, TruncText } from "../kit";
import { AppMenu, type MenuEntry } from "../Menu";
import { DialogHeader, Modal } from "../Modal";
import { bumpInfoRevision, info, preview, refresh } from "../store";
import { MONO } from "../theme";
import { showToast } from "../Toast";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import {
  evaluateTrainingSyncGuard,
  formatClockHms,
  formatRunTimestamp,
  formatSolveRate,
  isVpFinished,
  isVpStandingsSpoilerSafe,
  parseInfoReport,
  resolveProblemLabels,
  vpRemainingSeconds,
} from "./infoLogic";
import { medalAccentStyle, medalLabel, StandingsTable } from "./StandingsTable";
import type {
  BoardRunStatus,
  BoardStandings,
  VpFinishSummary,
  VpOjSyncReport,
  VpRun,
  VpSession,
  VpTrainingSyncReport,
} from "./types";

const SPEEDS = [1, 2, 5, 10] as const;
const OTHER_VERDICTS: BoardRunStatus[] = ["TLE", "MLE", "RE", "CE"];

export function VpView(props: {
  sessionId: string;
  onBack: () => void;
}) {
  const session = signal<VpSession | null>(null);
  const runs = signal<VpRun[]>([]);
  const standings = signal<BoardStandings | null>(null);
  const loadingStandings = signal(false);
  const standingsError = signal<string | null>(null);

  // Timer state
  const elapsed = signal(0);
  const paused = signal(false);
  const speed = signal<number>(1);

  // Quick score & runs management
  const activeProblemIdx = signal<number | null>(null);
  const runsDrawerOpen = signal(false);
  const editingRunId = signal<string | null>(null);
  const editMinuteDraft = signal("");

  // Standings filters
  const teamQuery = signal("");
  const groupFilter = signal<string | null>(null);

  // OJ sync & Finish confirmation
  const syncingOj = signal(false);
  const finishConfirmOpen = signal(false);
  const finishing = signal(false);

  // Post-contest review notes & training sync
  const notesDraft = signal("");
  const notesDirty = signal(false);
  const notesSavedFlag = createTransientFlag(1600);
  const syncingTraining = signal(false);

  const finished = computed(() => isVpFinished(session()));
  const durationSeconds = computed(() => standings()?.duration_seconds ?? 18000);
  const remaining = computed(() => vpRemainingSeconds(elapsed(), durationSeconds()));
  const problemLabels = computed(() => {
    const st = standings();
    if (st && st.problem_stats.length > 0) {
      return st.problem_stats.map((p) => p.label);
    }
    return resolveProblemLabels(undefined, 13);
  });

  const trainingGuard = computed(() => evaluateTrainingSyncGuard(info().root, info().readOnly));

  let standingsRequestSeq = 0;
  let lastPersistedElapsed = 0;

  function loadSessionAndRuns() {
    const sRes = preview.infoGetVpSession(props.sessionId);
    const loaded = parseInfoReport<VpSession | null>(sRes, null);
    if (loaded) {
      session.set(loaded);
      elapsed.set(loaded.elapsed_seconds);
      lastPersistedElapsed = loaded.elapsed_seconds;
      if (!notesDirty()) {
        notesDraft.set(loaded.notes_md ?? "");
      }
    }
    const rRes = preview.infoListVpRuns(props.sessionId);
    runs.set(parseInfoReport<VpRun[]>(rRes, []));
  }

  async function recomputeStandings() {
    const seq = ++standingsRequestSeq;
    loadingStandings.set(true);
    standingsError.set(null);
    try {
      const q = teamQuery().trim() || null;
      const res = await preview.infoComputeVpStandingsAsync(props.sessionId, groupFilter(), q, q);
      if (seq !== standingsRequestSeq) return;
      if (!res.ok) {
        standingsError.set(res.error ?? t("info.board.standingsError"));
        return;
      }
      const next = parseInfoReport<BoardStandings | null>(res, null);
      if (next) {
        standings.set(next);
      }
    } finally {
      if (seq === standingsRequestSeq) loadingStandings.set(false);
    }
  }

  function persistElapsed(nextSec: number, refreshBoard = false) {
    const clamped = Math.max(0, Math.min(durationSeconds(), Math.floor(nextSec)));
    elapsed.set(clamped);
    if (clamped !== lastPersistedElapsed) {
      const res = preview.infoUpdateVpElapsed(props.sessionId, clamped);
      if (res.ok) {
        const updated = parseInfoReport<VpSession | null>(res, null);
        if (updated) session.set(updated);
        lastPersistedElapsed = clamped;
      }
    }
    if (refreshBoard) {
      void recomputeStandings();
    }
  }

  function adjustTime(deltaSeconds: number) {
    if (finished()) return;
    persistElapsed(elapsed() + deltaSeconds, true);
  }

  function togglePause() {
    if (finished()) return;
    const nextPaused = !paused();
    paused.set(nextPaused);
    if (nextPaused) {
      persistElapsed(elapsed(), true);
    }
  }

  function recordRun(problemIndex: number, status: BoardRunStatus) {
    if (finished()) return;
    persistElapsed(elapsed(), false);
    const payload = {
      problem_index: problemIndex,
      timestamp_seconds: elapsed(),
      status,
      source: "manual",
    };
    const res = preview.infoAddVpRun(props.sessionId, JSON.stringify(payload));
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.quickScore") });
      return;
    }
    activeProblemIdx.set(null);
    loadSessionAndRuns();
    void recomputeStandings();
  }

  function saveRunMinute(run: VpRun) {
    const mins = Number.parseInt(editMinuteDraft().trim(), 10);
    editingRunId.set(null);
    if (!Number.isFinite(mins) || mins < 0) return;
    const res = preview.infoUpdateVpRun(run.id, JSON.stringify({ timestamp_seconds: mins * 60 }));
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.myRuns") });
      return;
    }
    loadSessionAndRuns();
    void recomputeStandings();
  }

  function deleteRun(run: VpRun) {
    const res = preview.infoDeleteVpRun(props.sessionId, run.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.deleteRun") });
      return;
    }
    loadSessionAndRuns();
    void recomputeStandings();
  }

  async function syncOjRuns(silent = false) {
    const cur = session();
    if (!cur || cur.oj_bindings.length === 0 || syncingOj()) return;
    if (!silent) syncingOj.set(true);
    try {
      const res = await preview.infoSyncVpOjAsync(props.sessionId);
      if (!res.ok) {
        if (!silent) showToast({ tone: "issues", text: res.error ?? t("info.vp.syncOj") });
        return;
      }
      const report = parseInfoReport<VpOjSyncReport | null>(res, null);
      const inserted = report?.inserted ?? 0;
      if (inserted > 0) {
        loadSessionAndRuns();
        void recomputeStandings();
      }
      if (!silent) {
        showToast({
          tone: "success",
          text: inserted > 0 ? t("info.vp.syncOjDone", { inserted }) : t("info.vp.syncOjNoNew"),
        });
      }
    } finally {
      if (!silent) syncingOj.set(false);
    }
  }

  async function confirmFinishVp() {
    if (finishing()) return;
    finishing.set(true);
    try {
      const res = await preview.infoFinishVpAsync(props.sessionId, elapsed());
      if (!res.ok) {
        showToast({ tone: "issues", text: res.error ?? t("info.vp.finish") });
        return;
      }
      const summary = parseInfoReport<VpFinishSummary | null>(res, null);
      if (summary) {
        session.set(summary.session);
        standings.set(summary.standings);
        elapsed.set(summary.session.elapsed_seconds);
        lastPersistedElapsed = summary.session.elapsed_seconds;
        notesDraft.set(summary.session.notes_md ?? "");
        notesDirty.set(false);
      } else {
        loadSessionAndRuns();
        void recomputeStandings();
      }
      finishConfirmOpen.set(false);
      bumpInfoRevision();
    } finally {
      finishing.set(false);
    }
  }

  function saveNotes() {
    const res = preview.infoUpdateVpNotes(props.sessionId, notesDraft());
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.review.saveNotes") });
      return;
    }
    const updated = parseInfoReport<VpSession | null>(res, null);
    if (updated) session.set(updated);
    notesDirty.set(false);
    notesSavedFlag.trigger();
  }

  function handleSyncTraining() {
    const guard = trainingGuard();
    if (!guard.allowed || syncingTraining()) return;
    syncingTraining.set(true);
    try {
      const res = preview.infoSyncVpToTraining(props.sessionId);
      if (!res.ok) {
        showToast({ tone: "issues", text: res.error ?? t("info.vp.review.syncTraining") });
        return;
      }
      const report = parseInfoReport<VpTrainingSyncReport | null>(res, null);
      showToast({
        tone: "success",
        text: t("info.vp.review.syncedTraining", { count: report?.entries_appended ?? 0 }),
      });
      loadSessionAndRuns();
      refresh();
      bumpInfoRevision();
    } finally {
      syncingTraining.set(false);
    }
  }

  // Initial load on sessionId change
  effect(() => {
    void props.sessionId;
    loadSessionAndRuns();
    void recomputeStandings();
  });

  // Recompute standings when search/group filter changes
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  effect(() => {
    void teamQuery();
    void groupFilter();
    if (filterTimer) clearTimeout(filterTimer);
    filterTimer = setTimeout(() => {
      void recomputeStandings();
    }, 120);
  });

  // Monotonic countdown timer while running
  effect(() => {
    if (finished() || paused()) return;
    let lastTickMs = Date.now();
    let ticksSinceSync = 0;
    const id = setInterval(() => {
      const now = Date.now();
      const deltaRealSec = Math.max(0, (now - lastTickMs) / 1000);
      lastTickMs = now;
      const step = Math.max(1, Math.round(deltaRealSec * speed()));
      const next = Math.min(durationSeconds(), elapsed() + step);
      elapsed.set(next);
      ticksSinceSync += 1;
      if (ticksSinceSync >= 15 || next >= durationSeconds()) {
        ticksSinceSync = 0;
        persistElapsed(next, true);
      }
    }, 1000);
    cleanup(() => clearInterval(id));
  });

  // OJ auto-sync every 60s when bindings exist and VP is active
  effect(() => {
    const cur = session();
    if (!cur || isVpFinished(cur) || cur.oj_bindings.length === 0) return;
    const id = setInterval(() => {
      void syncOjRuns(true);
    }, 60_000);
    cleanup(() => clearInterval(id));
  });

  cleanup(() => {
    if (filterTimer) clearTimeout(filterTimer);
    if (!finished() && elapsed() !== lastPersistedElapsed) {
      preview.infoUpdateVpElapsed(props.sessionId, elapsed());
    }
  });

  const speedMenuEntries = computed<MenuEntry[]>(() =>
    SPEEDS.map((s) => ({
      id: String(s),
      label: `${s}×`,
      icon: speed() === s ? "check" : undefined,
    })),
  );

  const safeStandings = computed(() => {
    const st = standings();
    const s = session();
    if (!st || !s) return null;
    return isVpStandingsSpoilerSafe(s, st) ? st : null;
  });

  const trainingDisabledReason = computed(() => {
    const g = trainingGuard();
    if (g.allowed) return null;
    return g.reason === "no_workspace"
      ? t("info.vp.review.disabledNoWorkspace")
      : t("info.vp.review.disabledReadOnly");
  });

  const virtualRow = computed(() => safeStandings()?.virtual_row ?? null);
  const nextMedal = computed(() => safeStandings()?.virtual_next_medal ?? null);

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} class="bg-card" testID="vp-view">
      {/* Fixed Top Bar */}
      <View
        class="border-b border-border bg-card"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[12],
          paddingHorizontal: SPACE[16],
          paddingVertical: SPACE[8],
          flexShrink: 0,
        }}
      >
        <Btn
          testID="vp-back-btn"
          size="sm"
          variant="ghost"
          icon="arrowLeft"
          label={t("info.vp.backToBoards")}
          onPress={() => {
            if (!finished()) persistElapsed(elapsed(), false);
            props.onBack();
          }}
        />

        <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
            <TruncText
              style={{
                fontSize: FONT_SIZE.body,
                lineHeight: LINE_HEIGHT.body,
                fontWeight: FONT_WEIGHT.semibold,
                flexShrink: 1,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
              class="text-foreground"
            >
              {session()?.contest_title ?? ""}
            </TruncText>
            <View
              class={finished() ? "bg-muted" : "bg-primary/12"}
              style={{
                paddingVertical: SPACE[2],
                paddingHorizontal: SPACE[6],
                borderRadius: RADIUS.xs,
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <Text
                style={{
                  fontSize: FONT_SIZE.micro,
                  fontWeight: FONT_WEIGHT.semibold,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
                class={finished() ? "text-secondary-foreground" : "text-primary"}
              >
                {finished() ? t("info.vp.status.finished") : t("info.vp.antiSpoilerBadge")}
              </Text>
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
            <Text style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
              {session()?.team_name ?? ""}
            </Text>
            {virtualRow() ? (
              <Text
                style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}
                class="text-foreground"
              >
                {`${t("info.vp.virtualRank")} #${virtualRow()!.rank ?? "—"}`}
              </Text>
            ) : null}
            {nextMedal() ? (
              <Text
                style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}
                class="text-primary"
              >
                {nextMedal()!.solved_gap > 0
                  ? t("info.vp.nextMedalGap", {
                      medal: medalLabel(nextMedal()!.target_medal),
                      solved: nextMedal()!.solved_gap,
                    })
                  : t("info.vp.nextMedalPenalty", {
                      medal: medalLabel(nextMedal()!.target_medal),
                      penalty: Math.max(0, nextMedal()!.penalty_gap_minutes),
                    })}
              </Text>
            ) : virtualRow()?.medal === "gold" ? (
              <Text style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-primary">
                {t("info.vp.inGold")}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Active Timer & Controls */}
        <If when={!finished()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexShrink: 0 }}>
            <View
              testID="vp-countdown-clock"
              class="bg-muted border border-border"
              style={{
                height: CONTROL.md,
                paddingHorizontal: SPACE[12],
                borderRadius: RADIUS.sm,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: FONT_SIZE.title,
                  fontWeight: FONT_WEIGHT.semibold,
                  fontFamily: MONO,
                  fontVariant: ["tabular-nums"],
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
                class={paused() ? "text-muted-foreground" : "text-foreground"}
              >
                {formatClockHms(remaining())}
              </Text>
            </View>

            <IconBtn
              testID="vp-pause-toggle"
              size="sm"
              icon={paused() ? "play" : "pause"}
              tone="foreground"
              tooltip={tip(paused() ? t("info.vp.resume") : t("info.vp.pause"))}
              onPress={togglePause}
            />

            <Btn
              testID="vp-minus-5m"
              size="sm"
              variant="ghost"
              label="-5m"
              tooltip={tip(t("info.vp.minusFiveMin"))}
              onPress={() => adjustTime(-300)}
            />
            <Btn
              testID="vp-plus-5m"
              size="sm"
              variant="ghost"
              label="+5m"
              tooltip={tip(t("info.vp.plusFiveMin"))}
              onPress={() => adjustTime(300)}
            />

            <AppMenu
              entries={speedMenuEntries()}
              minWidth={96}
              onSelect={(id) => {
                const next = Number.parseInt(id, 10);
                if (Number.isFinite(next) && next > 0) speed.set(next);
              }}
              trigger={
                <Btn
                  testID="vp-speed-trigger"
                  size="sm"
                  variant="outline"
                  label={`${speed()}×`}
                  tooltip={tip(t("info.vp.speed"))}
                />
              }
            />

            {(session()?.oj_bindings.length ?? 0) > 0 ? (
              <IconBtn
                testID="vp-sync-oj-btn"
                size="sm"
                icon="refreshCw"
                tone="secondary-foreground"
                disabled={syncingOj()}
                tooltip={tip(t("info.vp.syncOj"))}
                onPress={() => void syncOjRuns(false)}
              />
            ) : null}

            <Btn
              testID="vp-finish-btn"
              size="sm"
              variant="primary"
              icon="flag"
              label={t("info.vp.finish")}
              onPress={() => finishConfirmOpen.set(true)}
            />
          </View>
        </If>
      </View>

      {/* Active VP: Quick Scoring Bar + Collapsible My Runs */}
      <If when={!finished()}>
        <View
          class="border-b border-border bg-muted/30"
          style={{
            paddingHorizontal: SPACE[16],
            paddingVertical: SPACE[8],
            gap: SPACE[8],
            flexShrink: 0,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flexWrap: "wrap" }}>
            <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
              {t("info.vp.quickScore")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexWrap: "wrap", flex: 1 }}>
              {problemLabels().map((label, idx) => {
                const selected = activeProblemIdx() === idx;
                const cell = virtualRow()?.cells[idx];
                const isAc = cell?.status === "accepted" || cell?.status === "first_blood";
                const isWa = cell?.status === "attempted";
                return (
                  <Btn
                    testID={`vp-quick-prob-${label}`}
                    size="sm"
                    variant={selected ? "primary" : "outline"}
                    label={label}
                    style={
                      !selected && isAc
                        ? { backgroundColor: "rgba(34, 197, 94, 0.14)" }
                        : !selected && isWa
                          ? { backgroundColor: "rgba(239, 68, 68, 0.10)" }
                          : undefined
                    }
                    onPress={() => activeProblemIdx.set(selected ? null : idx)}
                  />
                );
              })}
            </View>
            <Btn
              testID="vp-my-runs-toggle"
              size="sm"
              variant="ghost"
              icon={runsDrawerOpen() ? "chevronUp" : "chevronDown"}
              label={`${t("info.vp.myRuns")} (${runs().length})`}
              onPress={() => runsDrawerOpen.set(!runsDrawerOpen())}
            />
          </View>

          {/* Inline quick verdict strip for selected problem */}
          <If when={activeProblemIdx() !== null}>
            <View
              testID="vp-quick-verdict-bar"
              style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], flexWrap: "wrap" }}
            >
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                {problemLabels()[activeProblemIdx() ?? 0] ?? ""}
              </Text>
              <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                {formatRunTimestamp(elapsed())}
              </Text>
              <Btn
                testID="vp-record-ac"
                size="sm"
                variant="primary"
                label={t("info.vp.recordAc")}
                onPress={() => recordRun(activeProblemIdx()!, "AC")}
              />
              <Btn
                testID="vp-record-wa"
                size="sm"
                variant="outline"
                label={t("info.vp.recordWa")}
                onPress={() => recordRun(activeProblemIdx()!, "WA")}
              />
              {OTHER_VERDICTS.map((v) => (
                <Btn
                  size="sm"
                  variant="ghost"
                  label={v}
                  onPress={() => recordRun(activeProblemIdx()!, v)}
                />
              ))}
            </View>
          </If>

          {/* Virtual Team Runs Editor */}
          <If when={runsDrawerOpen()}>
            <View
              testID="vp-runs-list"
              class="bg-card border border-border"
              style={{ borderRadius: RADIUS.sm, padding: SPACE[8], maxHeight: 160 }}
            >
              <If
                when={runs().length > 0}
                else={
                  <Text style={TYPE.caption} class="text-muted-foreground">
                    {t("info.vp.noRuns")}
                  </Text>
                }
              >
                <Scroll style={{ maxHeight: 144 }}>
                  <View style={{ gap: SPACE[4] }}>
                    {runs().map((r) => {
                      const label = problemLabels()[r.problem_index] ?? String(r.problem_index);
                      const isEditing = editingRunId() === r.id;
                      return (
                        <View
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: SPACE[8],
                            height: CONTROL.sm,
                          }}
                        >
                          <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, width: 28 }} class="text-foreground">
                            {label}
                          </Text>
                          <Text
                            style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, width: 52 }}
                            class={r.status === "AC" ? "text-primary" : "text-destructive"}
                          >
                            {r.status}
                          </Text>
                          <If
                            when={isEditing}
                            else={
                              <Btn
                                size="sm"
                                variant="ghost"
                                label={formatRunTimestamp(r.timestamp_seconds)}
                                onPress={() => {
                                  editMinuteDraft.set(String(Math.floor(r.timestamp_seconds / 60)));
                                  editingRunId.set(r.id);
                                }}
                              />
                            }
                          >
                            <View
                              class={`bg-card border border-primary ${FOCUS_RING}`}
                              style={{ width: 64, height: CONTROL.sm, borderRadius: RADIUS.xs, paddingHorizontal: SPACE[4], justifyContent: "center" }}
                            >
                              <Input
                                autoFocus
                                value={editMinuteDraft()}
                                onChange={(e) => editMinuteDraft.set(e.value)}
                                onSubmit={() => saveRunMinute(r)}
                                onBlur={() => saveRunMinute(r)}
                                class="bg-transparent text-foreground"
                                style={{ height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                              />
                            </View>
                          </If>
                          <Text style={{ ...TYPE.caption, flex: 1, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                            {r.source}
                          </Text>
                          <IconBtn
                            size="sm"
                            icon="trash"
                            tone="muted-foreground"
                            tooltip={tip(t("info.vp.deleteRun"))}
                            onPress={() => deleteRun(r)}
                          />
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

      {/* Post-Contest Review Summary & Upsolve & Notes & Training Sync */}
      <If when={finished()}>
        <View
          testID="vp-review-panel"
          class="border-b border-border bg-muted/25"
          style={{ padding: SPACE[16], gap: SPACE[12], flexShrink: 0 }}
        >
          {/* Stats & Training Sync Header */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[16], flexWrap: "wrap" }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[20] }}>
              <View style={{ gap: SPACE[2] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("info.vp.review.finalRank")}
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                  <Text
                    style={{ fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }}
                    class="text-foreground"
                  >
                    {session()?.final_rank != null ? `#${session()!.final_rank}` : "—"}
                  </Text>
                  {session()?.final_medal ? (
                    <View
                      style={{
                        paddingVertical: SPACE[2],
                        paddingHorizontal: SPACE[8],
                        borderRadius: RADIUS.xs,
                        justifyContent: "center",
                        backgroundColor: medalAccentStyle(session()?.final_medal)?.bg,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: FONT_SIZE.caption,
                          fontWeight: FONT_WEIGHT.semibold,
                          color: medalAccentStyle(session()?.final_medal)?.fg,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {medalLabel(session()?.final_medal)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <View style={{ gap: SPACE[2] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("info.vp.review.solved")}
                </Text>
                <Text
                  style={{ fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }}
                  class="text-foreground"
                >
                  {String(session()?.solved_count ?? 0)}
                </Text>
              </View>

              <View style={{ gap: SPACE[2] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("info.vp.review.penalty")}
                </Text>
                <Text
                  style={{ fontSize: FONT_SIZE.title, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }}
                  class="text-foreground"
                >
                  {String(session()?.penalty_minutes ?? 0)}
                </Text>
              </View>
            </View>

            <View style={{ alignItems: "flex-end", gap: SPACE[4] }}>
              <Btn
                testID="vp-sync-training-btn"
                variant="primary"
                icon="upload"
                label={t("info.vp.review.syncTraining")}
                disabled={!trainingGuard().allowed || syncingTraining()}
                tooltip={trainingDisabledReason() ? tip(trainingDisabledReason()!) : undefined}
                onPress={handleSyncTraining}
              />
              {trainingDisabledReason() ? (
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {trainingDisabledReason()}
                </Text>
              ) : session()?.synced_workspace ? (
                <Text style={TYPE.caption} class="text-primary">
                  {t("info.vp.review.alreadySynced")}
                </Text>
              ) : null}
            </View>
          </View>

          {/* Two-column Upsolve Recommendations + Review Notes */}
          <View style={{ flexDirection: "row", gap: SPACE[16], alignItems: "stretch" }}>
            {/* Recommended Upsolve Order */}
            <View
              class="bg-card border border-border"
              style={{ flex: 1, borderRadius: RADIUS.sm, padding: SPACE[12], gap: SPACE[8] }}
            >
              <View style={{ gap: SPACE[2] }}>
                <Text style={{ ...TYPE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                  {t("info.vp.review.upsolveTitle")}
                </Text>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("info.vp.review.upsolveDesc")}
                </Text>
              </View>
              <If
                when={(safeStandings()?.upsolve_recommendations?.length ?? 0) > 0}
                else={
                  <Text style={TYPE.caption} class="text-primary">
                    {t("info.vp.review.allSolved")}
                  </Text>
                }
              >
                <Scroll style={{ maxHeight: 112 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
                    {(safeStandings()?.upsolve_recommendations ?? []).map((rec) => (
                      <View
                        class="bg-muted/60 border border-border"
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[6],
                          height: CONTROL.sm,
                          paddingHorizontal: SPACE[8],
                          borderRadius: RADIUS.xs,
                        }}
                      >
                        <Text
                          style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }}
                          class="text-foreground"
                        >
                          {rec.problem_label}
                        </Text>
                        <Text
                          style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}
                          class="text-secondary-foreground"
                        >
                          {formatSolveRate(rec.solve_rate)}
                        </Text>
                        {rec.virtual_attempts > 0 ? (
                          <Text
                            style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}
                            class="text-destructive"
                          >
                            {`-${rec.virtual_attempts}`}
                          </Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                </Scroll>
              </If>
            </View>

            {/* Editable Review Notes */}
            <View
              class="bg-card border border-border"
              style={{ flex: 1, borderRadius: RADIUS.sm, padding: SPACE[12], gap: SPACE[8] }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={{ ...TYPE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
                  {t("info.vp.review.notesTitle")}
                </Text>
                <Btn
                  testID="vp-save-notes-btn"
                  size="sm"
                  variant="outline"
                  icon={notesSavedFlag.active() ? "check" : undefined}
                  label={notesSavedFlag.active() ? t("info.vp.review.notesSaved") : t("info.vp.review.saveNotes")}
                  disabled={!notesDirty() && !notesSavedFlag.active()}
                  onPress={saveNotes}
                />
              </View>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], paddingVertical: SPACE[4] }}
              >
                <Input
                  testID="vp-notes-input"
                  multiline
                  value={notesDraft()}
                  placeholder={t("info.vp.review.notesPlaceholder")}
                  onChange={(e) => {
                    notesDraft.set(e.value);
                    notesDirty.set(true);
                  }}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ minHeight: 72, fontSize: FONT_SIZE.caption }}
                />
              </View>
            </View>
          </View>
        </View>
      </If>

      {/* Standings Filter Row */}
      <View
        class="border-b border-border"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[8],
          paddingHorizontal: SPACE[16],
          paddingVertical: SPACE[8],
          flexShrink: 0,
        }}
      >
        <View
          class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
          style={{ width: 220, height: CONTROL.sm, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], flexDirection: "row", alignItems: "center", gap: SPACE[6] }}
        >
          <Icon name="search" size="sm" tone="muted-foreground" />
          <Input
            testID="vp-team-search"
            value={teamQuery()}
            placeholder={t("info.board.teamSearchPlaceholder")}
            onChange={(e) => teamQuery.set(e.value)}
            class="bg-transparent text-foreground placeholder:text-muted-foreground"
            style={{ flex: 1, height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
          />
        </View>
        <If when={loadingStandings()}>
          <DelayedSpinner active size={14} />
        </If>
      </View>

      {/* Standings Body */}
      <View style={{ flex: 1, minHeight: 0 }}>
        <If
          when={Boolean(safeStandings())}
          else={
            <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: SPACE[8] }}>
              <If when={Boolean(standingsError())}>
                <Text style={TYPE.body} class="text-destructive">
                  {standingsError()}
                </Text>
                <Btn size="sm" variant="outline" label={t("info.board.retry")} onPress={() => void recomputeStandings()} />
              </If>
              <If when={!standingsError()}>
                <DelayedSpinner active size={18} />
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("info.board.loadingStandings")}
                </Text>
              </If>
            </View>
          }
        >
          <StandingsTable standings={safeStandings()!} pinnedVirtualRow={virtualRow()} />
        </If>
      </View>

      {/* Finish Confirmation Modal */}
      <Modal open={finishConfirmOpen()} onClose={() => finishConfirmOpen.set(false)} width={400} testID="vp-finish-confirm-modal">
        <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
          <DialogHeader icon="flag" title={t("info.vp.finish")} description={t("info.vp.finishConfirm")} />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE[8] }}>
            <Btn variant="outline" label={t("common.cancel")} onPress={() => finishConfirmOpen.set(false)} />
            <Btn
              testID="vp-finish-confirm-btn"
              variant="primary"
              label={t("info.vp.finish")}
              disabled={finishing()}
              onPress={() => void confirmFinishVp()}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}
