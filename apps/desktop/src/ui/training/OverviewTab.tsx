// Training space View 1: Overview dashboard (Phase 6D §8.4).
// Inline empty-state onboarding when unconfigured, unified Overview Band (OJ Ratings + 3 KPIs in one card),
// rolling 12-month dual-mode heatmap, Rating trajectory, difficulty trend, and distributions with drilldown.

import { colorScheme, Scroll, Text, View } from "nsh";
import { Preview } from "xcpc-workstation/native";
import { resolveLocalized, t } from "../i18n";
import { FOCUS_RING, TruncText } from "../kit";
import { ratingTier } from "../logic";
import { cardShadow, tierColor } from "../theme";
import { showToast } from "../Toast";
import { colorTransition, CONTROL, FONT_WEIGHT, inner, RADIUS, SPACE, TYPE } from "../tokens";
import { readableNativeColor, resolveAccountRatingColor } from "./difficulty";
import { ojPlatformsMetadataMap } from "./difficultyState";
import { DifficultyTrendCard } from "./DifficultyTrendCard";
import { DistributionsRow } from "./DistributionsRow";
import { HeatmapCard } from "./HeatmapCard";
import { isEn, zhEn } from "./locale";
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
    const hasPlatformStats = (cur.platform_difficulty ?? []).some(
      (p) =>
        (p.kind === "tiers" && (p.tier_distribution?.length ?? 0) > 0) ||
        (p.kind === "rating" && (p.trend ?? []).some((pt) => pt.p75 != null || pt.p90 != null || pt.median != null)),
    );
    return hasPlatformStats || cur.difficulty_trend.some((p) => p.p75 != null || p.p90 != null);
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
                  const dotColor = () => {
                    const r = curRating();
                    if (r == null) return undefined;
                    const native = resolveAccountRatingColor(acc().platform, r, ojPlatformsMetadataMap());
                    if (native) return readableNativeColor(native, colorScheme() === "dark");
                    if (acc().platform.trim().toLowerCase() === "codeforces") {
                      return tierColor(ratingTier(r));
                    }
                    return undefined;
                  };
                  return (
                    <OverviewMetricCell
                      testID={`training-account-${acc().platform}`}
                      label={platformDisplayName(acc().platform, isEn())}
                      value={curRating() != null ? String(curRating()) : String(acc().solved_count)}
                      dotColor={dotColor()}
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
            // Global "next problem" = Core's first recommendation (8D §2, §8).
            const nextProblem = () => prog().recommended_problems[0];
            const nextNode = () => {
              const firstId = prog().recommended_next_ids[0];
              return firstId ? prog().nodes.find((n) => n.id === firstId) : undefined;
            };
            const achSum = () => prog().achievement_summary;
            const latestAch = () => {
              const id = achSum().latest_unlocked_id;
              return id ? prog().achievements.find((a) => a.id === id) : undefined;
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
                  flexWrap: "wrap",
                  gap: SPACE[24],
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

                {/* Middle: the single global next problem (title opens it, skill name jumps to the tree) */}
                <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], minWidth: 0, flexShrink: 1 }}>
                  <Text style={[TYPE.caption, { flexShrink: 0 }]} class="text-muted-foreground">
                    {t("training.progression.stripNext")}
                  </Text>
                  <If
                    when={nextProblem()}
                    else={
                      <If
                        when={nextNode()}
                        else={
                          <Text style={TYPE.caption} class="text-secondary-foreground">
                            {t("training.progression.stripAllLit")}
                          </Text>
                        }
                      >
                        {(rec) => (
                          <StripLink
                            testID="progression-strip-next-node"
                            label={resolveLocalized(rec().name) || rec().id}
                            onPress={() => props.onOpenSkillTree?.({ domainId: rec().domain, nodeId: rec().id })}
                          />
                        )}
                      </If>
                    }
                  >
                    {(rec) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], minWidth: 0, flexShrink: 1 }}>
                        <If when={rec().problem_key ?? rec().problem_id}>
                          <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"], flexShrink: 0 }]} class="text-muted-foreground">
                            {rec().problem_key ?? rec().problem_id}
                          </Text>
                        </If>
                        <StripLink
                          testID="progression-strip-next-problem"
                          label={rec().title}
                          strong
                          onPress={() => {
                            if (rec().url) {
                              const res = Preview.openExternalUrl(rec().url!);
                              if (!res.ok && res.error) showToast({ tone: "issues", text: res.error });
                            } else {
                              props.onOpenSkillTree?.({ domainId: rec().domain_id, nodeId: rec().node_id });
                            }
                          }}
                        />
                        <StripLink
                          testID="progression-strip-next-node"
                          label={resolveLocalized(rec().node_name) || rec().node_id}
                          onPress={() => props.onOpenSkillTree?.({ domainId: rec().domain_id, nodeId: rec().node_id })}
                        />
                      </View>
                    )}
                  </If>
                </View>

                {/* Right: Achievements X / Y + latest unlocked title (no mini hexagon: unreadable at this size) */}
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
              <DifficultyTrendCard
                points={d()!.difficulty_trend}
                platformDifficulty={d()!.platform_difficulty}
              />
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

/** A compact text link inside the progression strip. */
function StripLink(props: { label: string; onPress: () => void; testID: string; strong?: boolean }) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
      style={{
        height: CONTROL.sm,
        paddingLeft: SPACE[4],
        paddingRight: SPACE[4],
        borderRadius: RADIUS.xs,
        justifyContent: "center",
        minWidth: 0,
        flexShrink: 1,
        maxWidth: 240,
        ...colorTransition(),
      }}
    >
      <TruncText
        style={[TYPE.caption, { fontWeight: props.strong ? FONT_WEIGHT.semibold : undefined, numberOfLines: 1, textOverflow: "ellipsis" }]}
        class={props.strong ? "text-foreground" : "text-secondary-foreground"}
      >
        {props.label}
      </TruncText>
    </View>
  );
}
