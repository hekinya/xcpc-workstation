// Shared high-density scoreboard table for both final standings browsing (`BoardView`)
// and live / post-contest Local VP (`VpView`).
// Design system rules:
// - RankLand-inspired high-density columns: `#` (official), `R#` (overall), `S#` (school),
//   `Name` (team + org), `Score`, `Time`, and problem columns `A`–`M`.
// - XCPC Workstation's own restrained OKLCH-calibrated palette across all light & dark presets.
// - `tabular-nums` for all ranks, solve counts, penalties, and `tries/min` cells.
// - Never concatenate metadata with `·` or `|`; fixed-height single-line text uses ellipsis.

import { colorScheme, Scroll, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { Btn, TruncText } from "../kit";
import { oklchToHex, withAlpha } from "../oklch";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import { filterStandingsRows, formatBoardCellCompact } from "./infoLogic";
import type { BoardMedal, BoardProblemCell, BoardRow, BoardStandings } from "./types";

const PAGE_SIZE = 100;
const COL_OFFICIAL_W = 42;
const COL_OVERALL_W = 40;
const COL_SCHOOL_W = 40;
const COL_TEAM_W = 216;
const COL_SOLVED_W = 46;
const COL_PENALTY_W = 54;
const COL_PROB_W = 54;

/** Calm, distinct OKLCH hues for problem header top accent bars (A–M+). */
const PROBLEM_ACCENT_HUES = [
  25,  // A - warm terracotta
  235, // B - slate blue
  155, // C - sage emerald
  55,  // D - muted amber
  295, // E - soft plum
  195, // F - calm teal
  10,  // G - muted coral
  265, // H - indigo slate
  130, // I - olive green
  80,  // J - ochre
  335, // K - dusty rose
  215, // L - steel cyan
  175, // M - jade
];

/** Returns an OKLCH-calibrated calm accent color for a problem column header top line. */
export function problemHeaderAccent(index: number, dark: boolean): string {
  const h = PROBLEM_ACCENT_HUES[index % PROBLEM_ACCENT_HUES.length];
  return oklchToHex({
    l: dark ? 0.68 : 0.56,
    c: dark ? 0.11 : 0.12,
    h,
  });
}

export function medalLabel(medal: BoardMedal | null | undefined): string {
  switch (medal) {
    case "gold":
      return t("info.board.medal.gold");
    case "silver":
      return t("info.board.medal.silver");
    case "bronze":
      return t("info.board.medal.bronze");
    case "honorable":
      return t("info.board.medal.honorable");
    default:
      return "";
  }
}

export function medalAccentStyle(
  medal: BoardMedal | null | undefined,
  dark = colorScheme() === "dark",
): { bg: string; fg: string; bar: string } | null {
  switch (medal) {
    case "gold": {
      const bar = oklchToHex({ l: dark ? 0.78 : 0.68, c: 0.13, h: 82 });
      const fg = oklchToHex({ l: dark ? 0.84 : 0.46, c: 0.12, h: 78 });
      return { bg: withAlpha(bar, dark ? 0.18 : 0.15), fg, bar };
    }
    case "silver": {
      const bar = oklchToHex({ l: dark ? 0.74 : 0.62, c: 0.025, h: 250 });
      const fg = oklchToHex({ l: dark ? 0.82 : 0.44, c: 0.025, h: 250 });
      return { bg: withAlpha(bar, dark ? 0.2 : 0.16), fg, bar };
    }
    case "bronze": {
      const bar = oklchToHex({ l: dark ? 0.68 : 0.58, c: 0.10, h: 48 });
      const fg = oklchToHex({ l: dark ? 0.78 : 0.44, c: 0.10, h: 46 });
      return { bg: withAlpha(bar, dark ? 0.18 : 0.15), fg, bar };
    }
    default:
      return null;
  }
}

interface CellPalette {
  bg?: string;
  fg?: string;
  bold?: boolean;
}

/** OKLCH-calibrated restrained cell palette for light and dark themes. */
export function standingsCellPalette(cell: BoardProblemCell, dark: boolean): CellPalette {
  switch (cell.status) {
    case "first_blood": {
      const bg = oklchToHex({ l: dark ? 0.46 : 0.48, c: 0.12, h: 158 });
      const fg = oklchToHex({ l: 0.98, c: 0.008, h: 158 });
      return { bg, fg, bold: true };
    }
    case "accepted": {
      const base = oklchToHex({ l: dark ? 0.64 : 0.56, c: 0.09, h: 155 });
      const fg = oklchToHex({ l: dark ? 0.84 : 0.36, c: 0.09, h: 155 });
      return { bg: withAlpha(base, dark ? 0.20 : 0.15), fg, bold: true };
    }
    case "attempted": {
      const base = oklchToHex({ l: dark ? 0.62 : 0.58, c: 0.11, h: 18 });
      const fg = oklchToHex({ l: dark ? 0.78 : 0.46, c: 0.12, h: 18 });
      return { bg: withAlpha(base, dark ? 0.18 : 0.12), fg };
    }
    case "frozen": {
      const base = oklchToHex({ l: dark ? 0.64 : 0.58, c: 0.08, h: 235 });
      const fg = oklchToHex({ l: dark ? 0.82 : 0.42, c: 0.09, h: 235 });
      return { bg: withAlpha(base, dark ? 0.20 : 0.14), fg, bold: true };
    }
    default:
      return {};
  }
}

function formatOfficialRank(row: BoardRow): string {
  if (row.is_unofficial) return "*";
  return row.official_rank != null ? String(row.official_rank) : row.rank != null ? String(row.rank) : "—";
}

function formatSchoolRank(row: BoardRow): string {
  if (row.is_unofficial) return "*";
  return row.school_rank != null ? String(row.school_rank) : "";
}

function StandingsRowView(props: {
  row: BoardRow;
  rowIndex: number;
  dark: boolean;
  pinned?: boolean;
  selected?: boolean;
  onSelectTeam?: (row: BoardRow) => void;
}) {
  const row = props.row;
  const medalColors = !row.is_unofficial ? medalAccentStyle(row.medal, props.dark) : null;
  const clickable = Boolean(props.onSelectTeam && !row.is_virtual);
  const zebra = !props.pinned && !props.selected && !row.is_virtual && props.rowIndex % 2 === 1;

  return (
    <View
      testID={props.pinned ? "vp-pinned-row" : `board-row-${row.team_id}`}
      class={
        props.pinned
          ? "bg-primary/10 border-b border-primary/30"
          : props.selected
            ? "bg-accent border-b border-border"
            : row.is_virtual
              ? "bg-primary/8 border-b border-border"
              : zebra
                ? "bg-muted/25 border-b border-border hover:bg-muted/45"
                : "border-b border-border hover:bg-muted/45"
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        paddingVertical: SPACE[4],
        paddingRight: SPACE[8],
        gap: SPACE[4],
      }}
      onPress={clickable ? () => props.onSelectTeam?.(row) : undefined}
    >
      {/* 3px left accent bar: primary for virtual row, subtle medal bar for official medalists */}
      <View
        class={row.is_virtual || props.pinned ? "bg-primary" : undefined}
        style={{
          width: 3,
          alignSelf: "stretch",
          borderTopRightRadius: RADIUS.xs,
          borderBottomRightRadius: RADIUS.xs,
          backgroundColor: row.is_virtual || props.pinned ? undefined : medalColors?.bar,
          flexShrink: 0,
        }}
      />

      {/* # Official rank (or * for unofficial) */}
      <View style={{ width: COL_OFFICIAL_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            fontWeight: medalColors || row.is_virtual ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
            fontVariant: ["tabular-nums"],
            color: medalColors?.fg,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class={medalColors ? undefined : row.is_unofficial ? "text-muted-foreground" : "text-foreground"}
        >
          {formatOfficialRank(row)}
        </Text>
      </View>

      {/* R# Overall rank */}
      <View style={{ width: COL_OVERALL_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-muted-foreground"
        >
          {row.rank != null ? String(row.rank) : "—"}
        </Text>
      </View>

      {/* S# School rank */}
      <View style={{ width: COL_SCHOOL_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-muted-foreground"
        >
          {formatSchoolRank(row)}
        </Text>
      </View>

      {/* Team name & organization (2-line compact cell, both single-line ellipsis) */}
      <View style={{ width: COL_TEAM_W, minWidth: COL_TEAM_W, flexShrink: 0, gap: SPACE[2], paddingRight: SPACE[8] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], minWidth: 0 }}>
          {row.is_virtual ? (
            <View
              class="bg-primary/15"
              style={{
                paddingHorizontal: SPACE[4],
                paddingVertical: SPACE[0],
                borderRadius: RADIUS.xs,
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
                class="text-primary"
              >
                VP
              </Text>
            </View>
          ) : null}
          <TruncText
            style={{
              fontSize: FONT_SIZE.caption,
              lineHeight: LINE_HEIGHT.caption,
              fontWeight: FONT_WEIGHT.semibold,
              flex: 1,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
            class={row.is_virtual ? "text-primary" : "text-foreground"}
          >
            {row.team_name}
          </TruncText>
        </View>
        {row.organization ? (
          <TruncText
            style={{
              fontSize: FONT_SIZE.micro,
              lineHeight: LINE_HEIGHT.micro,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
            class="text-muted-foreground"
          >
            {row.organization}
          </TruncText>
        ) : null}
      </View>

      {/* Score (Solved count) */}
      <View style={{ width: COL_SOLVED_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.body,
            fontWeight: FONT_WEIGHT.semibold,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-foreground"
        >
          {String(row.solved)}
        </Text>
      </View>

      {/* Time (Penalty minutes) */}
      <View style={{ width: COL_PENALTY_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-muted-foreground"
        >
          {String(row.penalty_minutes)}
        </Text>
      </View>

      {/* Problem micro-cells (4px radius, 2px inner padding, tries/min) */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
        {row.cells.map((cell) => {
          const palette = standingsCellPalette(cell, props.dark);
          const text = formatBoardCellCompact(cell);
          return (
            <View
              style={{
                width: COL_PROB_W,
                height: CONTROL.md,
                borderRadius: RADIUS.xs,
                backgroundColor: palette.bg,
                alignItems: "center",
                justifyContent: "center",
                padding: SPACE[2],
                flexShrink: 0,
              }}
            >
              {text ? (
                <Text
                  style={{
                    fontSize: FONT_SIZE.micro,
                    lineHeight: LINE_HEIGHT.micro,
                    fontWeight: palette.bold ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                    fontVariant: ["tabular-nums"],
                    color: palette.fg,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {text}
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function StandingsTable(props: {
  standings: BoardStandings;
  officialOnly?: boolean;
  selectedTeamId?: string | null;
  pinnedVirtualRow?: BoardRow | null;
  onSelectTeam?: (row: BoardRow) => void;
}) {
  const visibleLimit = signal(PAGE_SIZE);
  const dark = () => colorScheme() === "dark";
  const rows = () => filterStandingsRows(props.standings.rows, Boolean(props.officialOnly));
  const shownRows = () => rows().slice(0, visibleLimit());
  const hasMore = () => rows().length > visibleLimit();
  const minTableWidth = () =>
    3 +
    COL_OFFICIAL_W +
    COL_OVERALL_W +
    COL_SCHOOL_W +
    COL_TEAM_W +
    COL_SOLVED_W +
    COL_PENALTY_W +
    props.standings.problem_stats.length * (COL_PROB_W + SPACE[4]) +
    SPACE[48];

  return (
    <View style={{ flex: 1, minHeight: 0 }} testID="board-standings-table">
      <Scroll horizontal style={{ flex: 1, minHeight: 0 }}>
        <View style={{ minWidth: minTableWidth(), flex: 1, minHeight: 0, flexDirection: "column" }}>
          {/* Column Header */}
          <View
            class="bg-muted/50 border-b border-border"
            style={{
              flexDirection: "row",
              alignItems: "center",
              height: 46,
              paddingRight: SPACE[8],
              gap: SPACE[4],
              flexShrink: 0,
            }}
          >
            <View style={{ width: 3, flexShrink: 0 }} />
            <View style={{ width: COL_OFFICIAL_W, alignItems: "center", flexShrink: 0 }} testID="board-col-official">
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.rank")}
              </Text>
            </View>
            <View style={{ width: COL_OVERALL_W, alignItems: "center", flexShrink: 0 }} testID="board-col-overall">
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.overallRank")}
              </Text>
            </View>
            <View style={{ width: COL_SCHOOL_W, alignItems: "center", flexShrink: 0 }} testID="board-col-school">
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.schoolRank")}
              </Text>
            </View>
            <View style={{ width: COL_TEAM_W, minWidth: COL_TEAM_W, flexShrink: 0 }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.team")}
              </Text>
            </View>
            <View style={{ width: COL_SOLVED_W, alignItems: "center", flexShrink: 0 }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.solved")}
              </Text>
            </View>
            <View style={{ width: COL_PENALTY_W, alignItems: "center", flexShrink: 0 }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.penalty")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              {props.standings.problem_stats.map((stat, idx) => (
                <View
                  style={{
                    width: COL_PROB_W,
                    height: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    gap: SPACE[2],
                  }}
                >
                  <View
                    style={{
                      width: COL_PROB_W - SPACE[8],
                      height: 2.5,
                      borderRadius: RADIUS.xs,
                      backgroundColor: problemHeaderAccent(idx, dark()),
                    }}
                  />
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: LINE_HEIGHT.micro,
                      fontWeight: FONT_WEIGHT.semibold,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                    class="text-foreground"
                  >
                    {stat.label}
                  </Text>
                  <Text
                    style={{
                      fontSize: FONT_SIZE.micro,
                      lineHeight: LINE_HEIGHT.micro,
                      fontVariant: ["tabular-nums"],
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                    class="text-muted-foreground"
                  >
                    {String(stat.solved_count)}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Pinned Virtual Team Row */}
          {props.pinnedVirtualRow ? (
            <StandingsRowView row={props.pinnedVirtualRow} rowIndex={0} dark={dark()} pinned />
          ) : null}

          {/* Scrollable Team Rows */}
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ flexDirection: "column" }}>
              {shownRows().map((row, idx) => (
                <StandingsRowView
                  row={row}
                  rowIndex={idx}
                  dark={dark()}
                  selected={props.selectedTeamId === row.team_id}
                  onSelectTeam={props.onSelectTeam}
                />
              ))}
              {hasMore() ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: SPACE[12],
                    paddingVertical: SPACE[16],
                  }}
                >
                  <Text style={{ ...TYPE.caption, fontVariant: ["tabular-nums"] }} class="text-muted-foreground">
                    {t("info.board.showingRows", { shown: shownRows().length, total: rows().length })}
                  </Text>
                  <Btn
                    size="sm"
                    variant="outline"
                    label={t("info.board.showMore")}
                    onPress={() => visibleLimit.set(visibleLimit() + PAGE_SIZE)}
                  />
                </View>
              ) : null}
            </View>
          </Scroll>
        </View>
      </Scroll>
    </View>
  );
}
