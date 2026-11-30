// Platform Rating trajectory chart on NSH <Canvas> (Phase 8E-Craft D-1, D-5, D-11):
// Flat section (no card frame), solid brand-primary curve, 3pt vertical tier color strip
// along the Y-axis, last-point dot by default, and hover/pin contest readout in the header.

import { Canvas, colorScheme, computed, effect, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { Segmented, TruncText } from "../kit";
import { SectionEmpty } from "../layout";
import { ratingTier } from "../logic";
import { tierColor, token } from "../theme";
import { matchRatingTier, readableNativeColor } from "./difficulty";
import { ojPlatformsMetadataMap } from "./difficultyState";
import { isEn } from "./locale";
import {
  niceRatingTicks,
  niceXTickIndices,
  platformDisplayName,
  type PlatformRatingSeries,
  type RatingPoint,
} from "./types";

import { FONT_SIZE, FONT_WEIGHT, SPACE, TYPE } from "../tokens";

const TIER_THRESHOLDS = [1200, 1400, 1600, 1900, 2100, 2400] as const;
function formatUnixDateShort(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatUnixYearMonth(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const CHART_H = 210;
const PAD_L = 44;
const PAD_R = 14;
const PAD_T = 12;
const PAD_B = 22;

export function RatingChartCard(props: { series: readonly PlatformRatingSeries[] }) {
  const selectedPlatform = signal<string>("");
  const hoveredIdx = signal<number | undefined>(undefined);
  const pinnedIdx = signal<number | undefined>(undefined);
  const chartW = signal(500);

  // Only platforms with rating history enter the platform switcher (Phase 8E B-4).
  const nonEmptySeries = computed(() => props.series.filter((s) => s.points.length > 0));

  effect(() => {
    const list = nonEmptySeries();
    if (list.length === 0) return;
    if (!list.some((s) => s.platform === selectedPlatform())) {
      selectedPlatform.set(list[0].platform);
      hoveredIdx.set(undefined);
      pinnedIdx.set(undefined);
    }
  });

  const activeSeries = computed(() => {
    const list = nonEmptySeries();
    return list.find((s) => s.platform === selectedPlatform()) ?? list[0];
  });

  const activePlatformKey = computed(() => (activeSeries()?.platform ?? "").trim().toLowerCase());
  const activeRatingSpec = computed(() => ojPlatformsMetadataMap().get(activePlatformKey())?.rating ?? null);

  const colorForRating = (r: number): string => {
    const spec = activeRatingSpec();
    const dark = colorScheme() === "dark";
    if (spec && spec.tiers.length > 0) {
      const tier = matchRatingTier(spec, r);
      if (tier?.color) return readableNativeColor(tier.color, dark);
    }
    if (activePlatformKey() === "codeforces") {
      return tierColor(ratingTier(r));
    }
    return token("primary");
  };

  const activeThresholds = computed<number[]>(() => {
    const spec = activeRatingSpec();
    if (spec && spec.tiers.length > 0) {
      return [...spec.tiers]
        .map((t) => t.min)
        .filter((v) => v > 0)
        .sort((a, b) => a - b);
    }
    if (activePlatformKey() === "codeforces") {
      return [...TIER_THRESHOLDS];
    }
    return [];
  });

  const points = computed<readonly RatingPoint[]>(() => activeSeries()?.points ?? []);

  const bounds = computed(() => {
    const pts = points();
    if (pts.length === 0) return { minY: 800, maxY: 2000 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of pts) {
      if (p.rating_after < lo) lo = p.rating_after;
      if (p.rating_after > hi) hi = p.rating_after;
    }
    const minY = Math.floor((lo - 100) / 200) * 200;
    const maxY = Math.max(minY + 400, Math.ceil((hi + 100) / 200) * 200);
    return { minY, maxY };
  });

  const inspectedIndex = () => {
    const pts = points();
    if (pts.length === 0) return undefined;
    const idx = hoveredIdx() ?? pinnedIdx();
    if (idx !== undefined && idx >= 0 && idx < pts.length) return idx;
    return undefined;
  };

  const inspectedPoint = () => {
    const pts = points();
    const idx = inspectedIndex();
    return idx !== undefined ? pts[idx] : undefined;
  };

  const xOfIndex = (idx: number, count: number, width: number): number => {
    const plotW = Math.max(1, width - PAD_L - PAD_R);
    if (count <= 1) return PAD_L + plotW / 2;
    return PAD_L + (idx / (count - 1)) * plotW;
  };

  const yOfRating = (rating: number, minY: number, maxY: number): number => {
    const plotH = CHART_H - PAD_T - PAD_B;
    const ratio = (rating - minY) / Math.max(1, maxY - minY);
    return PAD_T + plotH * (1 - Math.max(0, Math.min(1, ratio)));
  };

  const nearestIndex = (x: number): number | undefined => {
    const pts = points();
    if (pts.length === 0) return undefined;
    const w = chartW();
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(xOfIndex(i, pts.length, w) - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  };

  const platformItems = computed(() =>
    nonEmptySeries().map((s) => ({
      value: s.platform,
      label: platformDisplayName(s.platform, isEn()),
      testID: `rating-platform-${s.platform}`,
    })),
  );

  return (
    <View
      testID="training-rating-chart"
      style={{
        flex: 1,
        minWidth: 320,
        gap: SPACE[8],
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12], flex: 1, minWidth: 0 }}>
          <Text style={[TYPE.strong, { flexShrink: 0 }]} class="text-foreground">
            {t("training.rating.title")}
          </Text>
          {/* Hover/pin contest readout inline in header (zero layout shift, D-11) */}
          <If when={inspectedPoint()}>
            {(pt) => {
              const delta = () => pt().delta;
              return (
                <View
                  testID="training-rating-detail"
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flex: 1, minWidth: 0 }}
                >
                  <TruncText
                    style={{ fontSize: FONT_SIZE.caption, flexShrink: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }}
                    class="text-secondary-foreground"
                  >
                    {pt().contest_name}
                  </TruncText>
                  <If when={pt().rank != null}>
                    <Text style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], flexShrink: 0 }} class="text-muted-foreground">
                      {`#${pt().rank}`}
                    </Text>
                  </If>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      fontWeight: FONT_WEIGHT.semibold,
                      fontVariant: ["tabular-nums"],
                      flexShrink: 0,
                      color: colorForRating(pt().rating_after),
                    }}
                  >
                    {String(pt().rating_after)}
                  </Text>
                  <If when={delta() != null}>
                    <Text
                      style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"], flexShrink: 0 }}
                      class={delta()! >= 0 ? "text-chart-2" : "text-destructive"}
                    >
                      {delta()! >= 0 ? `+${delta()}` : String(delta())}
                    </Text>
                  </If>
                </View>
              );
            }}
          </If>
        </View>
        <If when={nonEmptySeries().length > 1}>
          <Segmented
            size="sm"
            items={platformItems()}
            value={activeSeries()?.platform ?? ""}
            onChange={(plat) => {
              selectedPlatform.set(plat);
              hoveredIdx.set(undefined);
              pinnedIdx.set(undefined);
            }}
            autoWidth
          />
        </If>
      </View>

      <If
        when={points().length >= 2}
        else={
          <SectionEmpty
            message={points().length === 0 ? t("training.rating.empty") : t("training.chart.tooLittleData")}
            style={{ height: CHART_H }}
          />
        }
      >
        <Canvas
          testID="training-rating-canvas"
          style={{ width: "100%", height: CHART_H }}
          onLayout={(e) => {
            if (e.bounds.size.width > 0) chartW.set(e.bounds.size.width);
          }}
          onMouseMove={(e) => hoveredIdx.set(nearestIndex(e.position.x))}
          onMouseLeave={() => hoveredIdx.set(undefined)}
          onPress={(e) => {
            const idx = nearestIndex(e.position.x);
            if (idx !== undefined) pinnedIdx.set(pinnedIdx() === idx ? undefined : idx);
          }}
          draw={(cx, size) => {
            const pts = points();
            const { minY, maxY } = bounds();
            const plotW = Math.max(1, size.width - PAD_L - PAD_R);
            const plotH = CHART_H - PAD_T - PAD_B;
            const borderCol = token("border");
            const mutedText = token("muted-foreground");
            const cardBg = token("card");
            const brandPrimary = token("primary");

            cx.clearRect(0, 0, size.width, size.height);

            // Clean round horizontal gridlines (including 3000+)
            cx.strokeStyle = borderCol;
            cx.lineWidth = 1;
            cx.font = "10.5px system-ui, sans-serif";
            cx.fillStyle = mutedText;
            cx.textAlign = "right";
            cx.textBaseline = "middle";
            const ticks = niceRatingTicks(minY, maxY);
            for (const v of ticks) {
              const y = yOfRating(v, minY, maxY);
              cx.beginPath();
              cx.moveTo(PAD_L, y);
              cx.lineTo(PAD_L + plotW, y);
              cx.stroke();
              cx.fillText(String(v), PAD_L - 10, y);
            }

            // 3pt vertical tier color strip along the Y-axis (D-5 & design-system §3.4)
            const thresholds = activeThresholds();
            if (thresholds.length > 0) {
              const edges: number[] = [minY];
              for (const th of thresholds) {
                if (th > minY && th < maxY) edges.push(th);
              }
              edges.push(maxY);
              const stripX = PAD_L - 5;
              const stripW = 3;
              for (let i = 0; i < edges.length - 1; i++) {
                const lo = edges[i];
                const hi = edges[i + 1];
                const yTop = yOfRating(hi, minY, maxY);
                const yBot = yOfRating(lo, minY, maxY);
                if (yBot - yTop > 0.5) {
                  cx.fillStyle = colorForRating((lo + hi) / 2);
                  cx.fillRect(stripX, yTop, stripW, yBot - yTop);
                }
              }
            }

            // Brand-primary single-color rating curve (D-5)
            if (pts.length > 0) {
              cx.strokeStyle = brandPrimary;
              cx.lineWidth = 2;
              cx.lineJoin = "round";
              cx.lineCap = "round";
              cx.beginPath();
              for (let i = 0; i < pts.length; i++) {
                const x = xOfIndex(i, pts.length, size.width);
                const y = yOfRating(pts[i].rating_after, minY, maxY);
                if (i === 0) cx.moveTo(x, y);
                else cx.lineTo(x, y);
              }
              cx.stroke();

              // Default: mark last point; on hover/pin: vertical hairline + highlighted point (D-11)
              const sel = inspectedIndex();
              const dotIdx = sel !== undefined && sel < pts.length ? sel : pts.length - 1;
              const p = pts[dotIdx];
              const dx = xOfIndex(dotIdx, pts.length, size.width);
              const dy = yOfRating(p.rating_after, minY, maxY);

              if (sel !== undefined) {
                cx.strokeStyle = borderCol;
                cx.lineWidth = 1;
                cx.beginPath();
                cx.moveTo(dx, PAD_T);
                cx.lineTo(dx, PAD_T + plotH);
                cx.stroke();
              }

              cx.fillStyle = brandPrimary;
              cx.beginPath();
              cx.arc(dx, dy, sel !== undefined ? 4.5 : 3.5, 0, Math.PI * 2);
              cx.fill();
              cx.strokeStyle = cardBg;
              cx.lineWidth = 1.5;
              cx.stroke();

              // Intermediate X-axis date ticks
              const spanSec = pts.length > 1 ? pts[pts.length - 1].at - pts[0].at : 0;
              const useYearMonth = spanSec > 180 * 86_400;
              const maxXTicks = Math.max(2, Math.min(5, Math.floor(plotW / 85)));
              const xIndices = niceXTickIndices(pts.length, maxXTicks);
              cx.fillStyle = mutedText;
              cx.textBaseline = "top";
              xIndices.forEach((idx, pos) => {
                const x = xOfIndex(idx, pts.length, size.width);
                const label = useYearMonth
                  ? formatUnixYearMonth(pts[idx].at)
                  : formatUnixDateShort(pts[idx].at);
                cx.textAlign =
                  pos === 0 ? "left" : pos === xIndices.length - 1 ? "right" : "center";
                cx.fillText(label, x, CHART_H - 16);
              });
            }
          }}
        />
      </If>
    </View>
  );
}
