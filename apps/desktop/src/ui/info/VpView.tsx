// Local Virtual Participation (VP) focus workspace & post-contest review (`docs/specs/info/board-vp.md`).
// - Active VP (`ended_at == null`): strict anti-spoiler mode; top control bar + classic VP progress bar
//   with freeze-window indicator; monotonic timer with pause/resume, replay speed (1x/2x/5x/10x),
//   manual +/-5m offset, official-only toggle, pinned virtual rank & medal delta, and quick A-M scoring bar.
// - Post-VP Review (`ended_at != null`): auto-unfrozen final rank/medal, recommended upsolve order,
//   editable Markdown review notes, and one-click sync to active workspace `training/logs.jsonl`.

import { cleanup, colorScheme, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "../i18n";
import { Icon } from "../Icon";
import { Btn, createTransientFlag, DelayedSpinner, FOCUS_RING, IconBtn, tip, TruncText } from "../kit";
import { AppMenu, type MenuEntry } from "../Menu";
import { DialogHeader, Modal } from "../Modal";
import { oklchToHex, withAlpha } from "../oklch";
import { bumpInfoRevision, info, preview, refresh } from "../store";
import { MONO } from "../theme";
import { showToast } from "../Toast";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import {
  computeVpProgress,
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
  const officialOnly = signal(false);
  const groupFilter = signal<string | null>(null);

  // Finish confirmation
  const finishConfirmOpen = signal(false);
  const finishing = signal(false);

  // Post-contest review notes & training sync
  const notesDraft = signal("");
  const notesDirty = signal(false);
  const notesSavedFlag = createTransientFlag(1600);
  const syncingTraining = signal(false);

  const finished = computed(() => isVpFinished(session()));
  const durationSeconds = computed(() => standings()?.duration_seconds ?? 18000);
  const frozenSeconds = computed(() => standings()?.frozen_seconds ?? 3600);
  const remaining = computed(() => vpRemainingSeconds(elapsed(), durationSeconds()));
  const progress = computed(() =>
    computeVpProgress(elapsed(), durationSeconds(), frozenSeconds(), session()?.apply_freeze ?? true),
  );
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
    if (!props.sessionId) return;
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
    if (!props.sessionId) return;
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
    if (clamped !== lastPersistedElapsed && props.sessionId) {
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
    if (finished() || !props.sessionId) return;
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
    if (!props.sessionId) return;
    const res = preview.infoDeleteVpRun(props.sessionId, run.id);
    if (!res.ok) {
      showToast({ tone: "issues", text: res.error ?? t("info.vp.deleteRun") });
      return;
    }
    loadSessionAndRuns();
    void recomputeStandings();
  }

  async function confirmFinishVp() {
    if (finishing() || !props.sessionId) return;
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
    if (!props.sessionId) return;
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
    if (!guard.allowed || syncingTraining() || !props.sessionId) return;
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
    if (!props.sessionId) return;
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

  // Monotonic timer while running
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

  cleanup(() => {
    if (filterTimer) clearTimeout(filterTimer);
    if (!finished() && props.sessionId && elapsed() !== lastPersistedElapsed) {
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
    return isVpStandingsSpoilerSafe(s, st, st.frozen_seconds ?? 3600) ? st : null;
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

  const statusPill = computed(() => {
    if (finished()) {
      return { label: t("info.vp.status.finished"), tone: "muted" as const };
    }
    if (paused()) {
      return { label: t("info.vp.status.paused"), tone: "muted" as const };
    }
    if (progress().inFreezeWindow) {
      return { label: t("info.vp.status.frozen"), tone: "frozen" as const };
    }
    return { label: t("info.vp.status.running"), tone: "running" as const };
  });

  const freezeSegmentBg = () => {
    const dark = colorScheme() === "dark";
    const base = oklchToHex({ l: dark ? 0.64 : 0.58, c: 0.08, h: 235 });
    return withAlpha(base, dark ? 0.32 : 0.24);
  };

  const acSoftBg = () => {
    const dark = colorScheme() === "dark";
    const base = oklchToHex({ l: dark ? 0.64 : 0.56, c: 0.09, h: 155 });
    return withAlpha(base, dark ? 0.22 : 0.16);
  };

  const waSoftBg = () => {
    const dark = colorScheme() === "dark";
    const base = oklchToHex({ l: dark ? 0.62 : 0.58, c: 0.11, h: 18 });
    return withAlpha(base, dark ? 0.20 : 0.14);
  };

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} class="bg-card" testID="vp-view">
      {/* Top Control Row */}
      <View
        class="border-b border-border bg-card"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: SPACE[8],
          paddingHorizontal: SPACE[12],
          paddingVertical: SPACE[8],
          flexShrink: 0,
          flexWrap: "wrap",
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

        <TruncText
          style={{
            fontSize: FONT_SIZE.body,
            lineHeight: LINE_HEIGHT.body,
            fontWeight: FONT_WEIGHT.semibold,
            flex: 1,
            minWidth: 140,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-foreground"
        >
          {session()?.contest_title ?? ""}
        </TruncText>

        {/* Active playback controls */}
        <If when={!finished()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], flexShrink: 0 }}>
            <IconBtn
              testID="vp-pause-toggle"
              size="sm"
              icon={paused() ? "play" : "pause"}
              tone="foreground"
              tooltip={tip(paused() ? t("info.vp.resume") : t("info.vp.pause"))}
              onPress={togglePause}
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
          </View>
        </If>

        {/* Official-only switch & Team/org search */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6], flexShrink: 0 }}>
          <Text style={TYPE.caption} class="text-secondary-foreground">
            {t("info.board.officialOnly")}
          </Text>
          <Switch
            testID="vp-official-only-toggle"
            checked={officialOnly()}
            onChange={(e) => officialOnly.set(e.checked)}
            trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
            thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
          />
        </View>

        <View
          class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
          style={{
            width: 176,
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

        <If when={!finished()}>
          <Btn
            testID="vp-finish-btn"
            size="sm"
            variant="primary"
            icon="flag"
            label={t("info.vp.finish")}
            onPress={() => finishConfirmOpen.set(true)}
          />
        </If>
      </View>

      {/* Classic VP Progress Bar Row (Active VP) */}
      <If when={!finished()}>
        <View
          testID="vp-progress-section"
          class="border-b border-border bg-muted/20"
          style={{
            paddingHorizontal: SPACE[16],
            paddingVertical: SPACE[8],
            gap: SPACE[6],
            flexShrink: 0,
          }}
        >
          {/* Elapsed | Status Pill | Remaining */}
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Text style={TYPE.caption} class="text-muted-foreground">
                {t("info.vp.elapsed")}
              </Text>
              <Text
                testID="vp-elapsed-clock"
                style={{
                  fontSize: FONT_SIZE.body,
                  fontWeight: FONT_WEIGHT.semibold,
                  fontFamily: MONO,
                  fontVariant: ["tabular-nums"],
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
                class="text-foreground"
              >
                {formatClockHms(elapsed())}
              </Text>
            </View>

            <View
              testID="vp-status-pill"
              class={
                statusPill().tone === "running"
                  ? "bg-primary/12"
                  : statusPill().tone === "frozen"
                    ? "bg-accent"
                    : "bg-muted"
              }
              style={{
                paddingVertical: SPACE[2],
                paddingHorizontal: SPACE[8],
                borderRadius: RADIUS.xs,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: FONT_SIZE.micro,
                  fontWeight: FONT_WEIGHT.semibold,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
                class={
                  statusPill().tone === "running"
                    ? "text-primary"
                    : statusPill().tone === "frozen"
                      ? "text-foreground"
                      : "text-muted-foreground"
                }
              >
                {statusPill().label}
              </Text>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <Text style={TYPE.caption} class="text-muted-foreground">
                {t("info.vp.remaining")}
              </Text>
              <Text
                testID="vp-countdown-clock"
                style={{
                  fontSize: FONT_SIZE.body,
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
          </View>

          {/* Horizontal Progress Track with Freeze Window Segment */}
          <View
            testID="vp-progress-bar"
            class="bg-muted"
            style={{
              height: 6,
              borderRadius: RADIUS.xs,
              overflow: "hidden",
              position: "relative",
              flexDirection: "row",
            }}
          >
            {/* Freeze window indicator segment (flex overlay on the right end of track) */}
            {progress().freezeWidthRatio > 0 ? (
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  flexDirection: "row",
                }}
              >
                <View style={{ flex: progress().freezeStartRatio }} />
                <View
                  testID="vp-progress-freeze-segment"
                  style={{
                    flex: progress().freezeWidthRatio,
                    backgroundColor: freezeSegmentBg(),
                  }}
                />
              </View>
            ) : null}
            {/* Elapsed fill */}
            <View
              testID="vp-progress-fill"
              class="bg-primary"
              style={{
                height: 6,
                flex: progress().elapsedRatio,
                borderRadius: RADIUS.xs,
              }}
            />
            <View style={{ flex: Math.max(0, 1 - progress().elapsedRatio) }} />
          </View>
        </View>
      </If>

      {/* Active VP: Compact Quick Scoring Bar + Virtual Team Rank/Medal Strip */}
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
          {/* Virtual team rank & next medal delta strip */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], flexWrap: "wrap" }}>
            <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
              {session()?.team_name ?? ""}
            </Text>
            {virtualRow() ? (
              <Text
                style={{ ...TYPE.caption, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}
                class="text-secondary-foreground"
              >
                {`${t("info.vp.virtualRank")} #${virtualRow()!.official_rank ?? virtualRow()!.rank ?? "—"}`}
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
                        ? { backgroundColor: acSoftBg() }
                        : !selected && isWa
                          ? { backgroundColor: waSoftBg() }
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
                          <View style={{ flex: 1 }} />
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
          <StandingsTable
            standings={safeStandings()!}
            officialOnly={officialOnly()}
            pinnedVirtualRow={virtualRow()}
          />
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
