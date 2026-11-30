// Merged "Difficulty" card (Phase 8E B-2 & B-4):
// Header: "难度" + right-side platform switcher (hidden when <= 1 platform).
// Upper: native difficulty distribution for the selected platform (400-pt buckets for rating,
//        plugin tiers for tiers), clickable to drill down to Submissions.
// Lower: P90 / P75 trend line (rating platforms); shows "这段时间数据太少" when < 2 points.

import { colorScheme, computed, effect, signal, Text, View } from "nsh";
import {
  TimeSeriesChart,
  type ArrayData,
  type ChartColors,
  type SeriesOptions,
} from "nsh-o11y";
import { t } from "../i18n";
import { FOCUS_RING, Segmented, TruncText } from "../kit";
import { SectionEmpty } from "../layout";
import { cardShadow, token } from "../theme";
import { localizedTierLabel, readableNativeColor } from "./difficulty";
import { isEn, zhEn } from "./locale";
import {
  platformDisplayName,
  type DifficultyBucket,
  type DifficultyTrendPoint,
  type PlatformDifficultyStats,
} from "./types";

import { CONTROL, FONT_SIZE, FONT_WEIGHT, RADIUS, SPACE } from "../tokens";
const CHART_H = 180;

/** Converts a trend period (`YYYY-MM`, `YYYY-Www`, or `YYYY-MM-DD`) into a local ms timestamp. */
function periodToTimestampMs(period: string, fallbackIndex: number): number {
  const weekMatch = /^(\d{4})-W(\d{2})$/.exec(period);
  if (weekMatch) {
    const year = Number(weekMatch[1]);
    const week = Number(weekMatch[2]);
    // ISO week 1 always contains Jan 4; compute Monday of that week in local time.
    const jan4 = new Date(year, 0, 4);
    const dow = (jan4.getDay() + 6) % 7; // Mon = 0 .. Sun = 6
    return new Date(year, 0, 4 - dow + (week - 1) * 7).getTime();
  }
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(period);
  if (ymMatch) {
    return new Date(Number(ymMatch[1]), Number(ymMatch[2]) - 1, 1).getTime();
  }
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (ymdMatch) {
    return new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3])).getTime();
  }
  const parsed = Date.parse(period);
  if (Number.isFinite(parsed)) return parsed;
  return Date.UTC(2020, 0, 1) + fallbackIndex * 86_400_000;
}

/** Converts a trend period (`YYYY-MM`, `YYYY-Www`, or `YYYY-MM-DD`) into a `YYYY-MM` month key. */
function periodToMonthKey(period: string): string {
  const ymMatch = /^(\d{4})-(\d{2})$/.exec(period);
  if (ymMatch) return period;
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (ymdMatch) return `${ymdMatch[1]}-${ymdMatch[2]}`;
  const weekMatch = /^(\d{4})-W(\d{2})$/.exec(period);
  if (weekMatch) {
    const year = Number(weekMatch[1]);
    const week = Number(weekMatch[2]);
    const jan4 = new Date(year, 0, 4);
    const dow = (jan4.getDay() + 6) % 7;
    const d = new Date(year, 0, 4 - dow + (week - 1) * 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  return period;
}

/** Aggregates weekly/daily points into monthly buckets so multi-year histories remain legible. */
function aggregateMonthly(points: readonly DifficultyTrendPoint[]): DifficultyTrendPoint[] {
  const buckets = new Map<
    string,
    { p75Sum: number; p75W: number; p90Sum: number; p90W: number; medSum: number; medW: number; ac: number; totalAc: number }
  >();
  for (const p of points) {
    if (p.p75 == null && p.p90 == null && p.median == null) continue;
    const key = periodToMonthKey(p.period);
    let b = buckets.get(key);
    if (!b) {
      b = { p75Sum: 0, p75W: 0, p90Sum: 0, p90W: 0, medSum: 0, medW: 0, ac: 0, totalAc: 0 };
      buckets.set(key, b);
    }
    const w = Math.max(1, p.rated_ac_count);
    if (p.p75 != null) {
      b.p75Sum += p.p75 * w;
      b.p75W += w;
    }
    if (p.p90 != null) {
      b.p90Sum += p.p90 * w;
      b.p90W += w;
    }
    if (p.median != null) {
      b.medSum += p.median * w;
      b.medW += w;
    }
    b.ac += p.rated_ac_count;
    b.totalAc += p.ac_count;
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, b]) => ({
      period,
      p75: b.p75W > 0 ? Math.round(b.p75Sum / b.p75W) : null,
      p90: b.p90W > 0 ? Math.round(b.p90Sum / b.p90W) : null,
      median: b.medW > 0 ? Math.round(b.medSum / b.medW) : null,
      ac_count: b.totalAc,
      rated_ac_count: b.ac,
    }));
}

/** Merges fine-grained rating buckets into clean 400-point bands (Phase 8E B-2). */
export function groupRatingBuckets400(buckets: readonly DifficultyBucket[]): DifficultyBucket[] {
  if (buckets.length === 0) return [];
  const bands: { label: string; min_rating: number | null; max_rating: number | null; ac_count: number }[] = [
    { label: "<1200", min_rating: null, max_rating: 1199, ac_count: 0 },
    { label: "1200–1599", min_rating: 1200, max_rating: 1599, ac_count: 0 },
    { label: "1600–1999", min_rating: 1600, max_rating: 1999, ac_count: 0 },
    { label: "2000–2399", min_rating: 2000, max_rating: 2399, ac_count: 0 },
    { label: "2400–2799", min_rating: 2400, max_rating: 2799, ac_count: 0 },
    { label: "2800+", min_rating: 2800, max_rating: null, ac_count: 0 },
  ];
  for (const b of buckets) {
    if (b.ac_count <= 0) continue;
    const rep = b.min_rating ?? (b.max_rating != null ? b.max_rating : 0);
    if (rep < 1200) bands[0].ac_count += b.ac_count;
    else if (rep < 1600) bands[1].ac_count += b.ac_count;
    else if (rep < 2000) bands[2].ac_count += b.ac_count;
    else if (rep < 2400) bands[3].ac_count += b.ac_count;
    else if (rep < 2800) bands[4].ac_count += b.ac_count;
    else bands[5].ac_count += b.ac_count;
  }
  return bands;
}

/** Computes a 3-period moving average over nullable values (NaN for missing). */
function smooth3(values: readonly (number | null | undefined)[]): number[] {
  return values.map((v, idx) => {
    if (v == null) return NaN;
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, idx - 1); j <= Math.min(values.length - 1, idx + 1); j += 1) {
      const val = values[j];
      if (val != null) {
        sum += val;
        count += 1;
      }
    }
    return count > 0 ? Math.round(sum / count) : NaN;
  });
}

export function DifficultyTrendCard(props: {
  points: readonly DifficultyTrendPoint[];
  buckets?: readonly DifficultyBucket[];
  platformDifficulty?: readonly PlatformDifficultyStats[];
  onSelectBucket?: (bucket: DifficultyBucket, platform?: string) => void;
}) {
  const hoveredIdx = signal<number | undefined>(undefined);
  const selectedPlatform = signal<string>("");

  const platforms = computed(() => props.platformDifficulty ?? []);

  effect(() => {
    const list = platforms();
    if (list.length === 0) return;
    if (!list.some((p) => p.platform === selectedPlatform())) {
      selectedPlatform.set(list[0].platform);
      hoveredIdx.set(undefined);
    }
  });

  const activePlatformStats = computed(() => {
    const list = platforms();
    if (list.length === 0) return undefined;
    return list.find((p) => p.platform === selectedPlatform()) ?? list[0];
  });

  const isTiersPlatform = computed(() => activePlatformStats()?.kind === "tiers");

  const activeBuckets = computed<DifficultyBucket[]>(() => {
    const st = activePlatformStats();
    const raw = st?.kind === "rating" && (st.buckets?.length ?? 0) > 0
      ? st.buckets!
      : (props.buckets ?? []);
    return groupRatingBuckets400(raw);
  });

  const maxBucketAc = computed(() => Math.max(1, ...activeBuckets().map((b) => b.ac_count)));
  const hasAnyBucketData = computed(() => activeBuckets().some((b) => b.ac_count > 0));

  const activeTrendSource = computed<readonly DifficultyTrendPoint[]>(() => {
    const st = activePlatformStats();
    if (st && st.kind === "rating") return st.trend ?? [];
    return props.points;
  });

  const ratedPoints = computed(() => aggregateMonthly(activeTrendSource()));

  const tierDistribution = computed(() => activePlatformStats()?.tier_distribution ?? []);
  const maxTierAc = computed(() => Math.max(1, ...tierDistribution().map((x) => x.ac_count)));

  const platformItems = computed(() =>
    platforms().map((p) => ({
      value: p.platform,
      label: platformDisplayName(p.platform, isEn()),
      testID: `trend-platform-${p.platform}`,
    })),
  );

  const bounds = computed(() => {
    const pts = ratedPoints();
    if (pts.length === 0) return { minY: 800, maxY: 2200 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      if (p.p75 != null) {
        lo = Math.min(lo, p.p75);
        hi = Math.max(hi, p.p75);
      }
      if (p.p90 != null) {
        lo = Math.min(lo, p.p90);
        hi = Math.max(hi, p.p90);
      }
    }
    const minY = Math.max(0, Math.floor((lo - 150) / 200) * 200);
    const maxY = Math.max(minY + 400, Math.ceil((hi + 150) / 200) * 200);
    return { minY, maxY };
  });

  const chartData = computed<ArrayData>(() => {
    const pts = ratedPoints();
    return {
      x: pts.map((p, i) => periodToTimestampMs(p.period, i)),
      ys: [
        smooth3(pts.map((p) => p.p90)),
        smooth3(pts.map((p) => p.p75)),
      ],
    };
  });

  const chartSeries = computed<SeriesOptions[]>(() => [
    {
      label: "P90",
      color: token("primary"),
      width: 2,
      spanGaps: true,
    },
    {
      label: "P75",
      color: token("chart-2"),
      width: 2,
      spanGaps: true,
    },
  ]);

  const chartColors = computed<ChartColors>(() => ({
    background: token("card"),
    text: token("foreground"),
    muted: token("muted-foreground"),
    grid: token("border"),
    cursor: token("muted-foreground"),
    selection: token("primary"),
    error: token("destructive"),
  }));

  const activePoint = () => {
    const pts = ratedPoints();
    if (pts.length === 0) return undefined;
    const idx = hoveredIdx();
    if (idx !== undefined && idx >= 0 && idx < pts.length) return pts[idx];
    return pts[pts.length - 1];
  };

  return (
    <View
      testID="training-trend-chart"
      class="bg-card border border-border"
      style={{
        flex: 1,
        minWidth: 320,
        borderRadius: RADIUS.lg,
        padding: SPACE[16],
        gap: SPACE[12],
        boxShadow: cardShadow(),
      }}
    >
      {/* Header: "难度" + single right-side platform switcher (hidden when <= 1 platform) */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE[8] }}>
        <Text style={{ fontSize: FONT_SIZE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
          {t("training.trend.title")}
        </Text>
        <If when={platforms().length > 1}>
          <Segmented
            items={platformItems()}
            value={activePlatformStats()?.platform ?? ""}
            onChange={(plat) => {
              selectedPlatform.set(plat);
              hoveredIdx.set(undefined);
            }}
            autoWidth
          />
        </If>
      </View>

      {/* Upper section: Native difficulty distribution (tiers for tiers-platform, 400-pt buckets for rating-platform) */}
      <If
        when={isTiersPlatform()}
        else={
          <If
            when={hasAnyBucketData()}
            else={<SectionEmpty message={t("training.chart.tooLittleData")} style={{ height: 120 }} />}
          >
            <View testID="training-buckets-card" style={{ gap: SPACE[4] }}>
              <Each of={activeBuckets()} key={(b) => b.label}>
                {(bucket, idx) => {
                  const pct = () =>
                    Math.max(bucket().ac_count > 0 ? 4 : 0, Math.round((bucket().ac_count / maxBucketAc()) * 100));
                  const barOpacity = () => {
                    const denom = Math.max(1, activeBuckets().length - 1);
                    return 0.42 + 0.58 * (idx() / denom);
                  };
                  return (
                    <View
                      testID={`training-bucket-${bucket().label}`}
                      onPress={
                        bucket().ac_count > 0 && props.onSelectBucket
                          ? () => props.onSelectBucket?.(bucket(), activePlatformStats()?.platform)
                          : undefined
                      }
                      class={bucket().ac_count > 0 ? `hover:bg-muted/70 rounded-[6px] ${FOCUS_RING}` : ""}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: SPACE[8],
                        paddingLeft: SPACE[6],
                        paddingRight: SPACE[6],
                        height: CONTROL.sm,
                        opacity: bucket().ac_count > 0 ? 1 : 0.45,
                      }}
                    >
                      <Text
                        style={{ width: 78, fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }}
                        class="text-secondary-foreground"
                      >
                        {bucket().label}
                      </Text>
                      <View style={{ flex: 1, height: 10, borderRadius: RADIUS.xs, overflow: "hidden" }} class="bg-muted">
                        <View
                          style={{
                            width: `${pct()}%`,
                            height: 10,
                            borderRadius: RADIUS.xs,
                            opacity: barOpacity(),
                          }}
                          class="bg-primary"
                        />
                      </View>
                      <Text
                        style={{ width: 36, textAlign: "right", fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"] }}
                        class="text-secondary-foreground"
                      >
                        {String(bucket().ac_count)}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        }
      >
        <If
          when={tierDistribution().length > 0}
          else={<SectionEmpty message={t("training.chart.tooLittleData")} style={{ height: CHART_H }} />}
        >
          <View testID="training-trend-tiers" style={{ gap: SPACE[6], paddingTop: SPACE[4] }}>
            <Each of={tierDistribution()} key={(item) => String(item.value)}>
              {(tier) => {
                const pct = () =>
                  tier().ac_count > 0 ? Math.max(4, Math.round((tier().ac_count / maxTierAc()) * 100)) : 0;
                const barColor = () => readableNativeColor(tier().color, colorScheme() === "dark");
                return (
                  <View
                    testID={`training-tier-bar-${tier().value}`}
                    onPress={
                      tier().ac_count > 0 && props.onSelectBucket
                        ? () =>
                            props.onSelectBucket?.(
                              {
                                label: localizedTierLabel(tier(), isEn()),
                                min_rating: tier().value,
                                max_rating: tier().value,
                                ac_count: tier().ac_count,
                              },
                              activePlatformStats()?.platform,
                            )
                        : undefined
                    }
                    class={tier().ac_count > 0 ? `hover:bg-muted/70 rounded-[6px] ${FOCUS_RING}` : ""}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: SPACE[8],
                      paddingLeft: SPACE[6],
                      paddingRight: SPACE[6],
                      height: CONTROL.sm,
                      opacity: tier().ac_count > 0 ? 1 : 0.45,
                    }}
                  >
                    <TruncText
                      style={{
                        width: 108,
                        fontSize: FONT_SIZE.caption,
                        fontWeight: FONT_WEIGHT.semibold,
                        color: barColor(),
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {localizedTierLabel(tier(), isEn())}
                    </TruncText>
                    <View style={{ flex: 1, height: 10, borderRadius: RADIUS.xs, overflow: "hidden" }} class="bg-muted">
                      <View
                        style={{
                          width: `${pct()}%`,
                          height: 10,
                          borderRadius: RADIUS.xs,
                          backgroundColor: barColor(),
                        }}
                      />
                    </View>
                    <Text
                      style={{
                        width: 36,
                        textAlign: "right",
                        fontSize: FONT_SIZE.caption,
                        fontVariant: ["tabular-nums"],
                      }}
                      class="text-secondary-foreground"
                    >
                      {String(tier().ac_count)}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </If>

      {/* Lower section: P90 / P75 trend line (rating platforms only) */}
      <If when={!isTiersPlatform()}>
        <View style={{ gap: SPACE[6], paddingTop: SPACE[8], borderTopWidth: 1 }} class="border-border">
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
            <Text style={{ fontSize: FONT_SIZE.caption }} class="text-muted-foreground">
              {zhEn("P90 / P75 趋势", "P90 / P75 Trend")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
                <View style={{ width: 8, height: 8, borderRadius: RADIUS.xs }} class="bg-primary" />
                <Text style={{ fontSize: FONT_SIZE.caption }} class="text-secondary-foreground">
                  P90
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
                <View style={{ width: 8, height: 8, borderRadius: RADIUS.xs }} class="bg-chart-2" />
                <Text style={{ fontSize: FONT_SIZE.caption }} class="text-secondary-foreground">
                  P75
                </Text>
              </View>
            </View>
          </View>

          <If
            when={ratedPoints().length >= 2}
            else={
              <SectionEmpty message={t("training.chart.tooLittleData")} style={{ height: CHART_H }} />
            }
          >
            <TimeSeriesChart
              testID="training-trend-canvas"
              data={chartData()}
              series={chartSeries()}
              unit="none"
              yMin={bounds().minY}
              yMax={bounds().maxY}
              colors={chartColors()}
              fontSize={10.5}
              legend={false}
              onCursor={(info) => hoveredIdx.set(info ? info.index : undefined)}
              style={{ width: "100%", height: CHART_H }}
            />

            <If when={activePoint()}>
              {(pt) => (
                <View
                  testID="training-trend-detail"
                  style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}
                >
                  <Text style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"] }} class="text-secondary-foreground">
                    {pt().period}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
                    <If when={pt().p90 != null}>
                      <Text
                        testID="training-trend-p90-val"
                        style={{
                          fontSize: FONT_SIZE.caption,
                          fontWeight: FONT_WEIGHT.semibold,
                          fontVariant: ["tabular-nums"],
                        }}
                        class="text-ring"
                      >
                        {`P90 ${pt().p90}`}
                      </Text>
                    </If>
                    <If when={pt().p75 != null}>
                      <Text
                        testID="training-trend-p75-val"
                        style={{
                          fontSize: FONT_SIZE.caption,
                          fontWeight: FONT_WEIGHT.semibold,
                          fontVariant: ["tabular-nums"],
                        }}
                        class="text-chart-2"
                      >
                        {`P75 ${pt().p75}`}
                      </Text>
                    </If>
                    <If when={pt().median != null}>
                      <Text
                        testID="training-trend-median-val"
                        style={{
                          fontSize: FONT_SIZE.caption,
                          fontVariant: ["tabular-nums"],
                        }}
                        class="text-secondary-foreground"
                      >
                        {`${zhEn("中位", "Med")} ${pt().median}`}
                      </Text>
                    </If>
                    <Text style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                      {t("training.trend.ratedAc", { count: pt().rated_ac_count })}
                    </Text>
                  </View>
                </View>
              )}
            </If>
          </If>
        </View>
      </If>
    </View>
  );
}
