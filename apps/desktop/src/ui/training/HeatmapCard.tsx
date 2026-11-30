// Rolling 12-month training heatmap (Phase 8E B-3):
// Fixed to GitHub-style past year (52-53 weeks ending today), brand teal 5-step count scale only.
// Hovering/pinning a day reads "过题 N，最难：<平台> <原生难度>".

import { Canvas, colorScheme, computed, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { cardShadow, token } from "../theme";
import { isEn } from "./locale";
import {
  buildRollingHeatmapGrid,
  heatmapCellColor,
  platformDisplayName,
  type HeatmapCell,
  type HeatmapGridDay,
} from "./types";

import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
const MONTH_LABELS_ZH = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const MONTH_LABELS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAY_LABELS_ZH = [
  [1, "一"],
  [3, "三"],
  [5, "五"],
] as const;
const WEEKDAY_LABELS_EN = [
  [1, "M"],
  [3, "W"],
  [5, "F"],
] as const;

const LEFT_LABEL_W = 22;
const RIGHT_PAD = 2;
const TOP_LABEL_H = 18;
const CELL_GAP = 3;

function computeGridGeometry(width: number, weeks: number) {
  const safeWeeks = Math.max(1, weeks);
  const availW = Math.max(200, width - LEFT_LABEL_W - RIGHT_PAD);
  const step = (availW + CELL_GAP) / safeWeeks;
  const cellSize = Math.max(6, Math.min(18, step - CELL_GAP));
  const actualStep = cellSize + CELL_GAP;
  const height = Math.ceil(TOP_LABEL_H + 7 * actualStep - CELL_GAP + 4);
  return { cellSize, step: actualStep, height };
}

export function HeatmapCard(props: {
  cells: readonly HeatmapCell[];
  endDate?: Date;
}) {
  const hovered = signal<HeatmapGridDay | undefined>(undefined);
  const pinned = signal<HeatmapGridDay | undefined>(undefined);
  const canvasWidth = signal(720);

  const grid = computed(() => buildRollingHeatmapGrid(props.cells, props.endDate));
  const activeDay = () => hovered() ?? pinned();

  const cellMetrics = computed(() => computeGridGeometry(canvasWidth(), grid().weeks));

  const dayLookup = computed(() => {
    const map = new Map<string, HeatmapGridDay>();
    for (const d of grid().days) map.set(`${d.weekIndex}:${d.dayOfWeek}`, d);
    return map;
  });

  const hitDay = (x: number, y: number): HeatmapGridDay | undefined => {
    const { step } = cellMetrics();
    const gx = x - LEFT_LABEL_W;
    const gy = y - TOP_LABEL_H;
    if (gx < 0 || gy < 0) return undefined;
    const w = Math.floor(gx / step);
    const d = Math.floor(gy / step);
    if (d < 0 || d > 6) return undefined;
    return dayLookup().get(`${w}:${d}`);
  };

  const totalAc = computed(() => grid().days.reduce((acc, d) => acc + d.acCount, 0));
  const activeDays = computed(() => grid().days.filter((d) => d.acCount > 0).length);

  return (
    <View
      testID="training-heatmap-card"
      class="bg-card border border-border"
      style={{
        borderRadius: RADIUS.lg,
        padding: SPACE[16],
        gap: SPACE[12],
        boxShadow: cardShadow(),
      }}
    >
      {/* Header: title ("过去一年") + rolling 12-month summary */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE[8] }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: SPACE[8] }}>
          <Text style={TYPE.strong} class="text-foreground">
            {t("training.heatmap.title")}
          </Text>
          <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
            {t("training.heatmap.yearSummary", { ac: totalAc(), days: activeDays() })}
          </Text>
        </View>
      </View>

      {/* Canvas grid */}
      <Canvas
        testID="training-heatmap-canvas"
        style={{ width: "100%", height: cellMetrics().height }}
        onLayout={(e) => {
          if (e.bounds.size.width > 0 && Math.abs(e.bounds.size.width - canvasWidth()) > 1) {
            canvasWidth.set(e.bounds.size.width);
          }
        }}
        onMouseMove={(e) => hovered.set(hitDay(e.position.x, e.position.y))}
        onMouseLeave={() => hovered.set(undefined)}
        onPress={(e) => {
          const hit = hitDay(e.position.x, e.position.y);
          if (hit) pinned.set(pinned()?.date === hit.date ? undefined : hit);
        }}
        draw={(cx, size) => {
          const dark = colorScheme() === "dark";
          const en = isEn();
          const g = grid();
          const sel = activeDay();
          const { cellSize, step } = computeGridGeometry(size.width, g.weeks);
          const mutedText = token("muted-foreground");
          const fg = token("foreground");
          const monthLabels = en ? MONTH_LABELS_EN : MONTH_LABELS_ZH;
          const weekdayLabels = en ? WEEKDAY_LABELS_EN : WEEKDAY_LABELS_ZH;

          cx.clearRect(0, 0, size.width, size.height);
          cx.font = "10px system-ui, sans-serif";
          cx.fillStyle = mutedText;
          cx.textBaseline = "top";
          cx.textAlign = "left";

          // Month labels aligned to column start
          let prevX = -999;
          for (const m of g.monthStarts) {
            const mx = LEFT_LABEL_W + m.weekIndex * step;
            if (mx - prevX >= 28 && mx < size.width - 18) {
              cx.fillText(monthLabels[m.month - 1] ?? "", mx, 2);
              prevX = mx;
            }
          }

          // Weekday labels (Mon / Wed / Fri)
          cx.textBaseline = "middle";
          cx.textAlign = "left";
          for (const [dow, label] of weekdayLabels) {
            const my = TOP_LABEL_H + dow * step + cellSize / 2;
            cx.fillText(label, 2, my);
          }

          // Cells filling full width cleanly (always 5-step brand teal count scale)
          const radius = Math.min(3, Math.max(1.5, cellSize * 0.22));
          for (const d of g.days) {
            const x = LEFT_LABEL_W + d.weekIndex * step;
            const y = TOP_LABEL_H + d.dayOfWeek * step;
            cx.fillStyle = heatmapCellColor(d, "count", dark);
            cx.beginPath();
            cx.roundRect(x, y, cellSize, cellSize, radius);
            cx.fill();

            if (sel && sel.date === d.date) {
              cx.strokeStyle = fg;
              cx.lineWidth = 1.5;
              cx.beginPath();
              cx.roundRect(x - 0.5, y - 0.5, cellSize + 1, cellSize + 1, radius);
              cx.stroke();
            }
          }
        }}
      />

      {/* Bottom detail strip (hovered/pinned day readout + compact legend) */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12], minHeight: LINE_HEIGHT.caption }}>
        <If when={activeDay()} else={<View />}>
          {(day) => {
            const topDiff = () => {
              const d = day();
              const lbl = isEn() ? (d.topProblemLabelEn || d.topProblemLabel) : d.topProblemLabel;
              if (lbl && lbl.trim() !== "") return lbl;
              if (d.topProblemRawRating != null) return String(d.topProblemRawRating);
              if (d.maxRating != null) return String(d.maxRating);
              return null;
            };
            const summaryLine = () => {
              const d = day();
              const diff = topDiff();
              if (d.acCount > 0 && diff) {
                const plat = d.topProblemPlatform ? platformDisplayName(d.topProblemPlatform, isEn()) : "";
                return t("training.heatmap.dayHardest", {
                  count: d.acCount,
                  platform: plat,
                  difficulty: diff,
                }).replace(/\s{2,}/g, " ").trim();
              }
              return t("training.heatmap.dayAc", { count: d.acCount });
            };
            return (
              <View testID="training-heatmap-detail" style={{ flexDirection: "row", alignItems: "center", gap: SPACE[8], flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"], flexShrink: 0 }} class="text-foreground">
                  {day().date}
                </Text>
                <Text
                  testID="training-heatmap-readout"
                  style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], flexShrink: 1 }}
                  class="text-secondary-foreground"
                >
                  {summaryLine()}
                </Text>
              </View>
            );
          }}
        </If>

        {/* Legend (brand teal 5-step scale) */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
          <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
            {t("training.heatmap.less")}
          </Text>
          <Each of={[0, 1, 2, 4, 6]} key={(v) => String(v)}>
            {(sample) => {
              const fakeDay: HeatmapGridDay = {
                date: "",
                weekIndex: 0,
                dayOfWeek: 0,
                month: 1,
                acCount: sample(),
                submissionCount: 1,
                maxRating: null,
                maxPriority: null,
                topProblemPlatform: null,
                topProblemKey: null,
                topProblemTitle: null,
                topProblemRawRating: null,
                topProblemLabel: null,
                topProblemLabelEn: null,
                topProblemColor: null,
              };
              return (
                <View
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 2.5, // token-exempt: heatmap cell corner radius
                    backgroundColor: heatmapCellColor(fakeDay, "count", colorScheme() === "dark"),
                  }}
                />
              );
            }}
          </Each>
          <Text style={{ fontSize: FONT_SIZE.micro, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
            {t("training.heatmap.more")}
          </Text>
        </View>
      </View>
    </View>
  );
}
