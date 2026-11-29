// Training space View 1: Overview dashboard (Phase 6D §8.4).
// Inline empty-state onboarding when unconfigured, unified Overview Band (OJ Ratings + 3 KPIs in one card),
// rolling 12-month dual-mode heatmap, Rating trajectory, difficulty trend, and distributions with drilldown.

import { Scroll, Text, View } from "nsh";
import { resolveLocalized, t } from "../i18n";
import { FOCUS_RING, TruncText } from "../kit";
import { ratingTier } from "../logic";
import { cardShadow, tierColor } from "../theme";
import { colorTransition, CONTROL, FONT_WEIGHT, inner, RADIUS, SPACE, TYPE } from "../tokens";
import { DifficultyTrendCard } from "./DifficultyTrendCard";
import { DistributionsRow } from "./DistributionsRow";
import { HeatmapCard } from "./HeatmapCard";
import { HexBadge } from "./HexBadge";
import { zhEn } from "./locale";
import { OnboardingEmptyState, type OnboardingOjSource } from "./OnboardingEmptyState";
import type { TrainingProgression } from "./progressionLogic";
import { RatingChartCard } from "./RatingChartCard";
import {
  platformDisplayName,
  type DifficultyBucket,
  type TimeWindow,
  type TrainingDashboardData,
} from "./types";

function OverviewMetricCell(props: {
  label: string;
  value: string;
  dotColor?: string;
  sub?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        flex: 1,
        minWidth: 112,
        gap: SPACE[4],
      }}
    >
      <Text style={TYPE.caption} class="text-muted-foreground">
        {props.label}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
        <Text style={TYPE.display} class="text-foreground">
          {props.value}
        </Text>
        <If when={props.dotColor}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: RADIUS.full,
              backgroundColor: props.dotColor!,
            }}
          />
        </If>
      </View>
      <If when={props.sub}>
        <TruncText
          style={[TYPE.caption, { fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }]}
          class="text-muted-foreground"
        >
          {props.sub!}
        </TruncText>
      </If>
    </View>
  );
}

export function OverviewTab(props: {
  data: TrainingDashboardData | undefined;
  progression?: TrainingProgression;
  ojSources?: readonly OnboardingOjSource[];
  hasConfiguredAccounts?: boolean;
  window: TimeWindow;
  tagMinRating: number | null;
  onTagMinRatingChange: (min: number | null) => void;
  onDrilldownBucket: (bucket: DifficultyBucket) => void;
  onDrilldownTag: (tag: string, minRating: number | null) => void;
  onOpenSkillTree?: (opts?: { domainId?: string; nodeId?: string }) => void;
  onOpenAchievements?: () => void;
  onAccountConfigured?: () => void;
  onOpenManualLog?: () => void;
}) {
  const d = () => props.data;
  const hasAnyData = () => {
    const cur = d();
    if (!cur) return false;
    return (
      cur.accounts.length > 0 ||
      Boolean(cur.has_local_records) ||
      cur.kpi.total_ac > 0 ||
      cur.kpi.total_submissions > 0 ||
      cur.rating_series.length > 0
    );
  };

  const hasRatingHistory = () => {
    const cur = d();
    if (!cur) return false;
    return cur.rating_series.some((s) => s.points.length > 0);
  };

  const hasDifficultyTrend = () => {
    const cur = d();
    if (!cur) return false;
    return cur.difficulty_trend.some((p) => p.p75 != null || p.p90 != null);
  };

  const activeWindowLabel = () => {
    switch (props.window) {
      case "30d":
        return t("training.window.30d");
      case "90d":
        return t("training.window.90d");
      case "year":
        return t("training.window.year");
      case "all":
        return t("training.window.all");
    }
  };

  return (
    <Scroll
      smoothWheel
      testID="training-overview-scroll"
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{ padding: SPACE[20], gap: SPACE[16], paddingBottom: SPACE[32] }}
    >
      <If
        when={hasAnyData()}
        else={
          <OnboardingEmptyState
            sources={props.ojSources ?? []}
            onAccountConfigured={props.onAccountConfigured ?? (() => {})}
            onOpenManualLog={props.onOpenManualLog}
          />
        }
      >
        {/* Unified Overview Band: OJ Ratings (configured/present) + Solved / Streak / Today in one card */}
        <If when={d()}>
          {(cur) => (
            <View
              testID="training-overview-band"
              class="bg-card border border-border"
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "flex-start",
                borderRadius: RADIUS.lg,
                padding: SPACE[16],
                gap: SPACE[24],
                boxShadow: cardShadow(),
              }}
            >
              <Each of={cur().accounts} key={(a) => a.platform}>
                {(acc) => {
                  const curRating = () => acc().rating;
                  const maxRating = () => acc().max_rating;
                  return (
                    <OverviewMetricCell
                      testID={`training-account-${acc().platform}`}
                      label={platformDisplayName(acc().platform)}
                      value={curRating() != null ? String(curRating()) : String(acc().solved_count)}
                      dotColor={curRating() != null ? tierColor(ratingTier(curRating())) : undefined}
                      sub={
                        maxRating() != null
                          ? t("training.kpi.maxRating", { rating: maxRating()! })
                          : t("training.kpi.subsCount", { count: acc().submission_count })
                      }
                    />
                  );
                }}
              </Each>
              <OverviewMetricCell
                testID="training-kpi-window"
                label={zhEn("过题", "Solved")}
                value={String(cur().kpi.window_ac)}
                sub={t("training.kpi.subsCount", { count: cur().kpi.window_submissions })}
              />
              <OverviewMetricCell
                testID="training-kpi-streak"
                label={zhEn("连续", "Streak")}
                value={t("training.kpi.days", { count: cur().kpi.streak_days })}
                sub={t("training.kpi.longestStreak", { count: cur().kpi.longest_streak_days })}
              />
              <OverviewMetricCell
                testID="training-kpi-today"
                label={zhEn("今日", "Today")}
                value={String(cur().kpi.today_ac)}
                sub={t("training.kpi.subsCount", { count: cur().kpi.today_submissions })}
              />
            </View>
          )}
        </If>

        {/* Slim ~48px Progression Summary Strip (Spec §6.1) */}
        <If when={props.progression}>
          {(prog) => {
            const treeSum = () => prog().tree_summary;
            const treePct = () =>
              treeSum().total_nodes > 0
                ? Math.min(100, Math.round((treeSum().lit_nodes / treeSum().total_nodes) * 100))
                : 0;
            const nextNode = () => {
              const firstId = prog().recommended_next_ids[0];
              return firstId ? prog().nodes.find((n) => n.id === firstId) : undefined;
            };
            const achSum = () => prog().achievement_summary;
            const latestAch = () => {
              const id = achSum().latest_unlocked_id;
              return id ? prog().achievements.find((a) => a.id === id) : undefined;
            };
            const latestTier = () => {
              const a = latestAch();
              if (!a || !a.unlocked) return 0;
              return a.kind === "tiered" ? a.current_tier : a.display_tier;
            };
            return (
              <View
                testID="training-progression-strip"
                class="bg-card border border-border"
                style={{
                  minHeight: 48,
                  borderRadius: RADIUS.lg,
                  paddingLeft: SPACE[16],
                  paddingRight: SPACE[16],
                  paddingTop: SPACE[8],
                  paddingBottom: SPACE[8],
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: SPACE[16],
                  boxShadow: cardShadow(),
                }}
              >
                {/* Left: Skill Tree X / Y + 4px teal bar */}
                <View
                  testID="progression-strip-skills"
                  onPress={() => props.onOpenSkillTree?.()}
                  class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE[12],
                    paddingLeft: SPACE[6],
                    paddingRight: SPACE[8],
                    height: CONTROL.lg,
                    borderRadius: inner(RADIUS.lg, SPACE[8]),
                    ...colorTransition(),
                  }}
                >
                  <Text
                    style={[TYPE.caption, { fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }]}
                    class="text-foreground"
                  >
                    {t("training.progression.stripSkills", {
                      lit: treeSum().lit_nodes,
                      total: treeSum().total_nodes,
                    })}
                  </Text>
                  <View
                    class="bg-muted"
                    style={{
                      width: 88,
                      height: 4,
                      borderRadius: RADIUS.full,
                      overflow: "hidden",
                    }}
                  >
                    <View
                      class="bg-primary"
                      style={{
                        width: `${treePct()}%`,
                        height: "100%",
                        borderRadius: RADIUS.full,
                      }}
                    />
                  </View>
                </View>

                {/* Center: Recommended Next + 1 clickable skill pill */}
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], minWidth: 0 }}>
                  <Text style={TYPE.caption} class="text-muted-foreground">
                    {t("training.progression.stripNext")}
                  </Text>
                  <If
                    when={nextNode()}
                    else={
                      <Text style={TYPE.caption} class="text-secondary-foreground">
                        {t("training.progression.stripAllLit")}
                      </Text>
                    }
                  >
                    {(rec) => (
                      <View
                        testID="progression-strip-next-pill"
                        onPress={() =>
                          props.onOpenSkillTree?.({
                            domainId: rec().domain,
                            nodeId: rec().id,
                          })
                        }
                        class={`bg-muted hover:bg-accent active:bg-accent ${FOCUS_RING}`}
                        style={{
                          height: CONTROL.sm,
                          paddingLeft: SPACE[8],
                          paddingRight: SPACE[8],
                          borderRadius: RADIUS.full,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[4],
                          maxWidth: 200,
                          ...colorTransition(),
                        }}
                      >
                        <View
                          style={{ width: 5, height: 5, borderRadius: RADIUS.full, flexShrink: 0 }}
                          class="bg-primary"
                        />
                        <TruncText
                          style={[TYPE.caption, { fontWeight: FONT_WEIGHT.semibold, flexShrink: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                          class="text-foreground"
                        >
                          {resolveLocalized(rec().name) || rec().id}
                        </TruncText>
                      </View>
                    )}
                  </If>
                </View>

                {/* Right: Achievements X / Y + latest unlocked mini hexagon & title */}
                <View
                  testID="progression-strip-achievements"
                  onPress={() => props.onOpenAchievements?.()}
                  class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE[8],
                    paddingLeft: SPACE[8],
                    paddingRight: SPACE[6],
                    height: CONTROL.lg,
                    borderRadius: inner(RADIUS.lg, SPACE[8]),
                    maxWidth: 280,
                    ...colorTransition(),
                  }}
                >
                  <Text
                    style={[TYPE.caption, { fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"], flexShrink: 0 }]}
                    class="text-foreground"
                  >
                    {t("training.progression.stripAchievements", {
                      unlocked: achSum().unlocked_count,
                      total: achSum().total_count,
                    })}
                  </Text>
                  <If when={latestAch()}>
                    {(ach) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], minWidth: 0 }}>
                        <HexBadge tier={latestTier()} unlocked={ach().unlocked} size={20} />
                        <TruncText
                          style={[TYPE.caption, { flexShrink: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                          class="text-secondary-foreground"
                        >
                          {resolveLocalized(ach().title) || ach().id}
                        </TruncText>
                      </View>
                    )}
                  </If>
                </View>
              </View>
            );
          }}
        </If>

        {/* Rolling 12-month dual-mode heatmap */}
        <If when={d()}>
          {(cur) => <HeatmapCard cells={cur().heatmap} />}
        </If>

        {/* Rating curve (only when rating history exists) + Solved problem difficulty trend */}
        <If when={d() && (hasRatingHistory() || hasDifficultyTrend())}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[12] }}>
            <If when={hasRatingHistory()}>
              <RatingChartCard series={d()!.rating_series} />
            </If>
            <If when={hasDifficultyTrend() || hasRatingHistory()}>
              <DifficultyTrendCard points={d()!.difficulty_trend} />
            </If>
          </View>
        </If>

        {/* Difficulty buckets + Tag distribution */}
        <If when={d()}>
          {(cur) => (
            <DistributionsRow
              buckets={cur().difficulty_buckets}
              tags={cur().tag_distribution}
              windowLabel={activeWindowLabel()}
              tagMinRating={props.tagMinRating}
              onTagMinRatingChange={props.onTagMinRatingChange}
              onSelectBucket={props.onDrilldownBucket}
              onSelectTag={props.onDrilldownTag}
            />
          )}
        </If>
      </If>
    </Scroll>
  );
}
