// Training space View 1: Overview dashboard (Phase 8E-Craft).
// Flat whitespace-separated sections (no nested cards, no redundant dividers):
// two-row KPI band (core 3 metrics on row 1, adaptive OJ Rating grid on row 2),
// "Next Problem" strip, rolling 12-month heatmap, Rating trajectory,
// and Difficulty & Tags with scoped time-range Segmented.

import { colorScheme, computed, Scroll, Text, View } from "nsh";
import { Preview } from "xcpc-workstation/native";
import { resolveLocalized, t } from "../i18n";
import { FOCUS_RING, Segmented, TruncText } from "../kit";
import { ratingTier } from "../logic";
import { tierColor } from "../theme";
import { showToast } from "../Toast";
import { colorTransition, CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import { readableNativeColor, resolveAccountRatingColor } from "./difficulty";
import { ojPlatformsMetadataMap } from "./difficultyState";
import { DifficultyTrendCard } from "./DifficultyTrendCard";
import { TagDistributionCard } from "./DistributionsRow";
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
  muted?: boolean;
  sub?: string;
  minWidth?: number;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      style={{
        minWidth: props.minWidth ?? 72,
        flexShrink: 0,
        gap: SPACE[4],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
        <If when={props.dotColor}>
          <View
            style={{
              width: 6, // token-exempt: 6pt OJ tier indicator dot (§3.4)
              height: 6,
              borderRadius: RADIUS.full,
              backgroundColor: props.dotColor,
              flexShrink: 0,
            }}
          />
        </If>
        <Text style={TYPE.caption} class="text-muted-foreground">
          {props.label}
        </Text>
      </View>
      <Text
        style={
          props.muted
            ? {
                fontSize: FONT_SIZE.title,
                lineHeight: LINE_HEIGHT.display,
                fontWeight: FONT_WEIGHT.regular,
                fontVariant: ["tabular-nums"],
              }
            : [TYPE.display, { fontVariant: ["tabular-nums"] }]
        }
        class={props.muted ? "text-muted-foreground" : "text-foreground"}
      >
        {props.value}
      </Text>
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
  onWindowChange?: (w: TimeWindow) => void;
  tagMinRating: number | null;
  onTagMinRatingChange: (min: number | null) => void;
  onDrilldownBucket: (bucket: DifficultyBucket, platform?: string) => void;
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

  const windowItems = computed(() => [
    { value: "30d" as const, label: t("training.window.30d"), testID: "training-window-30d" },
    { value: "90d" as const, label: t("training.window.90d"), testID: "training-window-90d" },
    { value: "year" as const, label: t("training.window.year"), testID: "training-window-year" },
    { value: "all" as const, label: t("training.window.all"), testID: "training-window-all" },
  ]);

  return (
    <Scroll
      smoothWheel
      testID="training-overview-scroll"
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{ alignItems: "center", padding: SPACE[20], paddingBottom: SPACE[32] }}
    >
      <View style={{ width: "100%", maxWidth: 1120, gap: SPACE[32] }}>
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
        {/* Overview KPI Band: <= 3 OJs uses one balanced left/right split row; >= 4 OJs wraps cleanly to 2 rows */}
        <If when={d()}>
          {(cur) => {
            const hasAccounts = () => cur().accounts.length > 0;
            const splitTwoRows = () => cur().accounts.length > 3;
            const renderAccounts = () => (
              <View
                testID="training-overview-accounts"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "flex-start",
                  columnGap: SPACE[32],
                  rowGap: SPACE[16],
                }}
              >
                <Each of={cur().accounts} key={(a) => a.platform}>
                  {(acc) => {
                    const curRating = () => {
                      const r = acc().rating;
                      return r != null && r > 0 ? r : null;
                    };
                    const maxRating = () => {
                      const m = acc().max_rating;
                      return m != null && m > 0 ? m : null;
                    };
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
                    const displayValue = () => {
                      const r = curRating();
                      if (r != null) return String(r);
                      if (acc().solved_count > 0) {
                        return zhEn(`过题 ${acc().solved_count}`, `${acc().solved_count} solved`);
                      }
                      return "—";
                    };
                    const isMuted = () => curRating() == null && acc().solved_count <= 0;
                    const displaySub = () => {
                      if (curRating() != null) {
                        if (maxRating() != null) {
                          return t("training.kpi.maxRating", { rating: maxRating()! });
                        }
                        return acc().submission_count > 0
                          ? t("training.kpi.subsCount", { count: acc().submission_count })
                          : undefined;
                      }
                      return acc().submission_count > 0
                        ? t("training.kpi.subsCount", { count: acc().submission_count })
                        : undefined;
                    };
                    return (
                      <OverviewMetricCell
                        testID={`training-account-${acc().platform}`}
                        label={platformDisplayName(acc().platform, isEn())}
                        value={displayValue()}
                        dotColor={dotColor()}
                        muted={isMuted()}
                        sub={displaySub()}
                        minWidth={84}
                      />
                    );
                  }}
                </Each>
              </View>
            );
            const renderCoreMetrics = () => (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  gap: SPACE[32],
                  flexShrink: 0,
                }}
              >
                <OverviewMetricCell
                  testID="training-kpi-window"
                  label={zhEn("过题", "Solved")}
                  value={String(cur().kpi.window_ac)}
                  muted={cur().kpi.window_ac === 0}
                  sub={t("training.kpi.subsCount", { count: cur().kpi.window_submissions })}
                />
                <OverviewMetricCell
                  testID="training-kpi-streak"
                  label={zhEn("连续", "Streak")}
                  value={t("training.kpi.days", { count: cur().kpi.streak_days })}
                  muted={cur().kpi.streak_days === 0}
                  sub={t("training.kpi.longestStreak", { count: cur().kpi.longest_streak_days })}
                />
                <OverviewMetricCell
                  testID="training-kpi-today"
                  label={zhEn("今日", "Today")}
                  value={String(cur().kpi.today_ac)}
                  muted={cur().kpi.today_ac === 0}
                  sub={t("training.kpi.subsCount", { count: cur().kpi.today_submissions })}
                />
              </View>
            );
            return (
              <View
                testID="training-overview-band"
                style={
                  splitTwoRows()
                    ? { flexDirection: "column", gap: SPACE[20] }
                    : {
                        flexDirection: "row",
                        flexWrap: "wrap",
                        alignItems: "flex-start",
                        justifyContent: hasAccounts() ? "space-between" : "flex-start",
                        columnGap: SPACE[32],
                        rowGap: SPACE[20],
                      }
                }
              >
                <If when={hasAccounts()}>{renderAccounts()}</If>
                {renderCoreMetrics()}
              </View>
            );
          }}
        </If>

        {/* Flat Next-Problem strip (only actionable "Next Problem" stays on Overview) */}
        <If when={props.progression}>
          {(prog) => {
            const nextProblem = () => prog().recommended_problems[0];
            const nextNode = () => {
              const firstId = prog().recommended_next_ids[0];
              return firstId ? prog().nodes.find((n) => n.id === firstId) : undefined;
            };
            return (
              <View
                testID="training-progression-strip"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: SPACE[8],
                  minWidth: 0,
                }}
              >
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
            );
          }}
        </If>

        {/* Rolling 12-month heatmap (chapter divider separates top summary from timeline analytics) */}
        <If when={d()}>
          {(cur) => (
            <View class="border-t border-border" style={{ paddingTop: SPACE[24] }}>
              <HeatmapCard cells={cur().heatmap} />
            </View>
          )}
        </If>

        {/* Rating curve (flat section, only when rating history exists; unaffected by time-range filter) */}
        <If when={d() && hasRatingHistory()}>
          <RatingChartCard series={d()!.rating_series} />
        </If>

        {/* Difficulty & Tags flat section (chapter divider marks start of time-window-scoped breakdown) */}
        <If when={d()}>
          {(cur) => (
            <View class="border-t border-border" style={{ paddingTop: SPACE[24], gap: SPACE[16] }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE[8] }}>
                <Text style={TYPE.strong} class="text-foreground">
                  {zhEn("难度与标签", "Difficulty & Tags")}
                </Text>
                <Segmented
                  size="sm"
                  items={windowItems()}
                  value={props.window}
                  onChange={(w) => props.onWindowChange?.(w)}
                  autoWidth
                />
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[24] }}>
                <DifficultyTrendCard
                  points={cur().difficulty_trend}
                  buckets={cur().difficulty_buckets}
                  platformDifficulty={cur().platform_difficulty}
                  onSelectBucket={props.onDrilldownBucket}
                />
                <TagDistributionCard
                  tags={cur().tag_distribution}
                  tagMinRating={props.tagMinRating}
                  onTagMinRatingChange={props.onTagMinRatingChange}
                  onSelectTag={props.onDrilldownTag}
                />
              </View>
            </View>
          )}
        </If>
      </If>
      </View>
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
