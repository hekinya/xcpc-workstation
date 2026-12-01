// "难度" block of the overview's 难度与标签 section (Phase 8F-Refine O-5), per platform in its
// native terms (R-1), platform switch on the right of the caption sub-title:
// - Distribution: unified rating bands (G-2, from Core) or the platform's native tiers; one brand
//   color, length = count; hover darkens, click drills into 提交.
// - Trend: monthly points, each over the trailing 6 months (computed in Core), drawn as a median
//   line over a soft P25–P75 band across the full history (not the time window); points with too
//   few rated problems are skipped, no point markers; the readout appears only while hovering.
//   Tiers platforms label the vertical axis with their tier names.

import { Canvas, computed, effect, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { FOCUS_RING, Segmented, TruncText } from "../kit";
import { SectionEmpty } from "../layout";
import { SANS, token } from "../theme";
import { localizedTierLabel } from "./difficulty";
import { isEn, zhEn } from "./locale";
import { SubTitle } from "./OverviewSection";
import {
  niceRatingTicks,
  platformDisplayName,
  type DifficultyBucket,
  type DifficultyTrendPoint,
  type PlatformDifficultyStats,
  type PlatformTierCount,
} from "./types";

import { colorTransition, CONTROL, FONT_SIZE, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";

const CHART_H = 160;
const PAD_L = 44;
const MAX_TIER_PAD_L = 148;
const PAD_R = 8;
const PAD_T = 8;
const PAD_B = 20;
const MIN_YEAR_TICK_GAP = 42;
/** Points whose 6-month window has fewer rated problems than this are not drawn. */
export const MIN_TREND_SAMPLES = 5;

/** Estimates rendered width of a short axis label without needing Canvas `measureText`. */
function estimateAxisLabelWidth(label: string, fontSize: number): number {
  let w = 0;
  for (const ch of label) {
    w += ch.charCodeAt(0) > 0x7f ? fontSize : fontSize * 0.65;
  }
  return w;
}

/** Computes left padding wide enough to fit tier labels without truncation. */
export function computeTierAxisPadL(labels: readonly string[], fontSize = FONT_SIZE.micro - 0.5): number {
  let maxW = 0;
  for (const label of labels) {
    maxW = Math.max(maxW, estimateAxisLabelWidth(label, fontSize));
  }
  return Math.max(PAD_L, Math.min(MAX_TIER_PAD_L, Math.ceil(maxW) + 12));
}

/**
 * Picks whole-year ticks inside `(startYear, endYear]` with a clean step (`1, 2, 5, 10, …`)
 * so adjacent labels are always at least `minGap` px apart and never collide.
 */
export function pickYearTicks(startYear: number, endYear: number, plotWidth: number, minGap = MIN_YEAR_TICK_GAP): number[] {
  if (endYear <= startYear || plotWidth <= 0) return [];
  const span = endYear - startYear;
  const maxLabels = Math.max(1, Math.floor(plotWidth / minGap));
  const steps = [1, 2, 5, 10, 20, 50];
  let step = steps[steps.length - 1];
  for (const s of steps) {
    if (Math.ceil(span / s) <= maxLabels) {
      step = s;
      break;
    }
  }
  const first = step === 1 ? startYear + 1 : Math.ceil((startYear + 1) / step) * step;
  const out: number[] = [];
  for (let y = first; y <= endYear; y += step) out.push(y);
  return out;
}

/** `YYYY-MM` -> local ms timestamp of the month start. */
function monthStartMs(period: string): number | null {
  const m = /^(\d{4})-(\d{2})$/.exec(period);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime() : null;
}

/** Trend points worth drawing: monthly, with a median and enough rated problems. */
export function drawableTrend(points: readonly DifficultyTrendPoint[]): (DifficultyTrendPoint & { ms: number })[] {
  const out: (DifficultyTrendPoint & { ms: number })[] = [];
  for (const p of points) {
    const ms = monthStartMs(p.period);
    if (ms == null || p.median == null || p.rated_ac_count < MIN_TREND_SAMPLES) continue;
    out.push({ ...p, ms });
  }
  return out.sort((a, b) => a.ms - b.ms);
}

/** Months between two month-start timestamps (consecutive months -> 1). */
function monthGap(a: number, b: number): number {
  const da = new Date(a);
  const db = new Date(b);
  return (db.getFullYear() - da.getFullYear()) * 12 + (db.getMonth() - da.getMonth());
}

function bandLabel(label: string): string {
  return label.replace("-", "–");
}

/** One distribution row: label, single-brand-color bar (hover darkens), count. */
function DistributionRow(props: {
  label: string;
  count: number;
  max: number;
  labelWidth: number;
  onPress?: () => void;
  testID?: string;
}) {
  const pct = () => (props.count > 0 ? Math.max(2, (props.count / props.max) * 100) : 0);
  return (
    <View
      testID={props.testID}
      onPress={props.count > 0 ? props.onPress : undefined}
      class={props.count > 0 && props.onPress ? `group hover:bg-muted ${FOCUS_RING}` : ""}
      style={{
        height: CONTROL.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[8],
        paddingLeft: SPACE[6],
        paddingRight: SPACE[6],
        borderRadius: RADIUS.sm,
        ...colorTransition(),
      }}
    >
      <TruncText
        style={[TYPE.caption, { width: props.labelWidth, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }]}
        class="text-secondary-foreground"
      >
        {props.label}
      </TruncText>
      <View style={{ flex: 1, height: SPACE[8] }}>
        <View
          class="bg-primary/75 group-hover:bg-primary"
          style={{ width: `${pct()}%`, height: SPACE[8], borderRadius: RADIUS.xs, ...colorTransition() }}
        />
      </View>
      <Text style={[TYPE.caption, { width: 32, textAlign: "right", fontVariant: ["tabular-nums"] }]} class="text-foreground">
        {String(props.count)}
      </Text>
    </View>
  );
}

export function DifficultyTrendCard(props: {
  platformDifficulty?: readonly PlatformDifficultyStats[];
  onSelectBucket?: (bucket: DifficultyBucket, platform?: string) => void;
}) {
  const selectedPlatform = signal<string>("");
  const hoveredIdx = signal<number | undefined>(undefined);
  const chartW = signal(400);

  // Only platforms with difficulty data are listed.
  const platforms = computed(() =>
    (props.platformDifficulty ?? []).filter(
      (p) =>
        (p.buckets ?? []).some((b) => b.ac_count > 0) ||
        (p.tier_distribution ?? []).some((x) => x.ac_count > 0) ||
        drawableTrend(p.trend ?? []).length > 0,
    ),
  );

  effect(() => {
    const list = platforms();
    if (list.length === 0) return;
    if (!list.some((p) => p.platform === selectedPlatform())) {
      selectedPlatform.set(list[0].platform);
      hoveredIdx.set(undefined);
    }
  });

  const active = computed(() => platforms().find((p) => p.platform === selectedPlatform()) ?? platforms()[0]);
  const isTiers = () => active()?.kind === "tiers";
  const buckets = computed(() => active()?.buckets ?? []);
  const tiers = computed<PlatformTierCount[]>(() => active()?.tier_distribution ?? []);
  const maxCount = computed(() =>
    Math.max(1, ...(isTiers() ? tiers().map((x) => x.ac_count) : buckets().map((b) => b.ac_count))),
  );
  const trend = computed(() => drawableTrend(active()?.trend ?? []));

  const tierLabelOf = (value: number): string => {
    const list = tiers();
    if (list.length === 0) return String(Math.round(value));
    let best = list[0];
    for (const x of list) if (Math.abs(x.value - value) < Math.abs(best.value - value)) best = x;
    return localizedTierLabel(best, isEn());
  };

  const yRange = computed(() => {
    const pts = trend();
    if (isTiers()) {
      const vals = tiers().map((x) => x.value);
      const lo = Math.min(...vals, ...pts.map((p) => p.p25 ?? p.median!));
      const hi = Math.max(...vals, ...pts.map((p) => p.p75 ?? p.median!));
      return { min: lo - 0.5, max: hi + 0.5 };
    }
    if (pts.length === 0) return { min: 800, max: 2000 };
    const lo = Math.min(...pts.map((p) => p.p25 ?? p.median!));
    const hi = Math.max(...pts.map((p) => p.p75 ?? p.median!));
    const min = Math.max(0, Math.floor((lo - 100) / 200) * 200);
    return { min, max: Math.max(min + 400, Math.ceil((hi + 100) / 200) * 200) };
  });

  const xRange = computed(() => {
    const pts = trend();
    if (pts.length === 0) return { min: 0, max: 1 };
    return { min: pts[0].ms, max: Math.max(pts[pts.length - 1].ms, pts[0].ms + 1) };
  });

  const padL = computed(() =>
    isTiers() ? computeTierAxisPadL(tiers().map((x) => localizedTierLabel(x, isEn()))) : PAD_L,
  );

  const xOf = (ms: number, width: number) => {
    const { min, max } = xRange();
    const left = padL();
    return left + ((ms - min) / Math.max(1, max - min)) * Math.max(1, width - left - PAD_R);
  };
  const yOf = (v: number) => {
    const { min, max } = yRange();
    const ratio = (v - min) / Math.max(1e-6, max - min);
    return PAD_T + (CHART_H - PAD_T - PAD_B) * (1 - Math.max(0, Math.min(1, ratio)));
  };

  const nearest = (x: number): number | undefined => {
    const pts = trend();
    if (pts.length === 0) return undefined;
    let best = 0;
    for (let i = 1; i < pts.length; i++) {
      if (Math.abs(xOf(pts[i].ms, chartW()) - x) < Math.abs(xOf(pts[best].ms, chartW()) - x)) best = i;
    }
    return best;
  };

  const hovered = () => {
    const i = hoveredIdx();
    return i === undefined ? undefined : trend()[i];
  };
  const fmt = (v: number | null | undefined) => (v == null ? "—" : isTiers() ? tierLabelOf(v) : String(v));

  const platformItems = computed(() =>
    platforms().map((p) => ({
      value: p.platform,
      label: platformDisplayName(p.platform, isEn()),
      testID: `trend-platform-${p.platform}`,
    })),
  );

  return (
    <View testID="training-trend-chart" style={{ flex: 1, minWidth: 320, gap: SPACE[12] }}>
      <SubTitle
        title={t("training.trend.title")}
        trailing={
          <If when={platforms().length > 1}>
            <Segmented
              size="sm"
              items={platformItems()}
              value={active()?.platform ?? ""}
              onChange={(plat) => {
                selectedPlatform.set(plat);
                hoveredIdx.set(undefined);
              }}
              autoWidth
            />
          </If>
        }
      />

      <If when={active()} else={<SectionEmpty message={t("training.chart.tooLittleData")} style={{ height: 120 }} />}>
        <View testID="training-buckets-card" style={{ gap: SPACE[2] }}>
          <If
            when={isTiers()}
            else={
              <Each of={buckets()} key={(b) => b.label}>
                {(b) => (
                  <DistributionRow
                    testID={`training-bucket-${b().label}`}
                    label={bandLabel(b().label)}
                    count={b().ac_count}
                    max={maxCount()}
                    labelWidth={72}
                    onPress={() => props.onSelectBucket?.(b(), active()?.platform)}
                  />
                )}
              </Each>
            }
          >
            <Each of={tiers()} key={(x) => String(x.value)}>
              {(x) => (
                <DistributionRow
                  testID={`training-tier-bar-${x().value}`}
                  label={localizedTierLabel(x(), isEn())}
                  count={x().ac_count}
                  max={maxCount()}
                  labelWidth={96}
                  onPress={() =>
                    props.onSelectBucket?.(
                      { label: localizedTierLabel(x(), isEn()), min_rating: x().value, max_rating: x().value, ac_count: x().ac_count },
                      active()?.platform,
                    )
                  }
                />
              )}
            </Each>
          </If>
        </View>

        <View style={{ gap: SPACE[4] }}>
          {/* Readout only while hovering; fixed height so nothing shifts */}
          <View testID="training-trend-detail" style={{ height: LINE_HEIGHT.caption, flexDirection: "row", alignItems: "center", gap: SPACE[8] }}>
            <If when={hovered()}>
              {(pt) => (
                <>
                  <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-foreground">
                    {pt().period}
                  </Text>
                  <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-secondary-foreground">
                    {`${zhEn("中位", "Median")} ${fmt(pt().median)}`}
                  </Text>
                  <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
                    {`P25–P75 ${fmt(pt().p25)}–${fmt(pt().p75)}`}
                  </Text>
                  <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
                    {t("training.trend.ratedAc", { count: pt().rated_ac_count })}
                  </Text>
                </>
              )}
            </If>
          </View>
          <If
            when={trend().length >= 2}
            else={<SectionEmpty message={t("training.chart.tooLittleData")} style={{ height: CHART_H }} />}
          >
            <Canvas
              testID="training-trend-canvas"
              style={{ width: "100%", height: CHART_H }}
              onLayout={(e) => {
                if (e.bounds.size.width > 0) chartW.set(e.bounds.size.width);
              }}
              onMouseMove={(e) => hoveredIdx.set(nearest(e.position.x))}
              onMouseLeave={() => hoveredIdx.set(undefined)}
              draw={(cx, size) => {
                const pts = trend();
                const w = size.width;
                const muted = token("muted-foreground");
                const border = token("border");
                const primary = token("primary");
                cx.clearRect(0, 0, w, size.height);
                cx.font = `${FONT_SIZE.micro - 0.5}px ${SANS}`;
                cx.textBaseline = "middle";
                cx.textAlign = "right";

                // Y axis: rating ticks, or the platform's tier labels.
                const left = padL();
                const { min, max } = yRange();
                const yTicks = isTiers()
                  ? tiers().map((x) => x.value).filter((v) => v >= min && v <= max)
                  : niceRatingTicks(min, max);
                cx.strokeStyle = border;
                cx.lineWidth = 1;
                for (const v of yTicks) {
                  const y = yOf(v);
                  cx.beginPath();
                  cx.moveTo(left, y);
                  cx.lineTo(w - PAD_R, y);
                  cx.stroke();
                  cx.fillStyle = muted;
                  const label = isTiers() ? tierLabelOf(v) : String(v);
                  cx.fillText(label, left - 6, y);
                }

                // Runs of consecutive months form one band + line; gaps break them.
                const runs: (typeof pts)[] = [];
                for (const p of pts) {
                  const last = runs[runs.length - 1];
                  if (last && monthGap(last[last.length - 1].ms, p.ms) === 1) last.push(p);
                  else runs.push([p]);
                }
                cx.fillStyle = primary;
                cx.globalAlpha = 0.1;
                for (const run of runs) {
                  if (run.length < 2) continue;
                  cx.beginPath();
                  run.forEach((p, i) => {
                    const x = xOf(p.ms, w);
                    const y = yOf(p.p75 ?? p.median!);
                    if (i === 0) cx.moveTo(x, y);
                    else cx.lineTo(x, y);
                  });
                  for (let i = run.length - 1; i >= 0; i--) cx.lineTo(xOf(run[i].ms, w), yOf(run[i].p25 ?? run[i].median!));
                  cx.closePath();
                  cx.fill();
                }
                cx.globalAlpha = 1;
                cx.strokeStyle = primary;
                cx.lineWidth = 2;
                cx.lineJoin = "round";
                cx.lineCap = "round";
                cx.lineWidth = 1.75;
                for (const run of runs) {
                  if (run.length < 2) continue;
                  cx.beginPath();
                  run.forEach((p, i) => {
                    if (i === 0) cx.moveTo(xOf(p.ms, w), yOf(p.median!));
                    else cx.lineTo(xOf(p.ms, w), yOf(p.median!));
                  });
                  cx.stroke();
                }

                // Hover hairline + point.
                const hi = hoveredIdx();
                if (hi !== undefined && pts[hi]) {
                  const x = xOf(pts[hi].ms, w);
                  cx.strokeStyle = border;
                  cx.lineWidth = 1;
                  cx.beginPath();
                  cx.moveTo(x, PAD_T);
                  cx.lineTo(x, CHART_H - PAD_B);
                  cx.stroke();
                  cx.fillStyle = primary;
                  cx.beginPath();
                  cx.arc(x, yOf(pts[hi].median!), 3.5, 0, Math.PI * 2);
                  cx.fill();
                }

                // X axis: whole years with automatic thinning when the span is wide, else first / last month.
                cx.fillStyle = muted;
                cx.textBaseline = "top";
                const { min: x0, max: x1 } = xRange();
                const y0 = new Date(x0).getFullYear();
                const y1 = new Date(x1).getFullYear();
                const plotW = Math.max(1, w - left - PAD_R);
                const yearTicks = pickYearTicks(y0, y1, plotW);
                if (yearTicks.length >= 1) {
                  cx.textAlign = "center";
                  for (const yr of yearTicks) {
                    const x = xOf(new Date(yr, 0, 1).getTime(), w);
                    if (x < left + 14 || x > w - PAD_R - 14) continue;
                    cx.fillText(String(yr), x, CHART_H - PAD_B + 6);
                  }
                } else {
                  cx.textAlign = "left";
                  cx.fillText(pts[0].period, left, CHART_H - PAD_B + 6);
                  cx.textAlign = "right";
                  cx.fillText(pts[pts.length - 1].period, w - PAD_R, CHART_H - PAD_B + 6);
                }
              }}
            />
          </If>
        </View>
      </If>
    </View>
  );
}
