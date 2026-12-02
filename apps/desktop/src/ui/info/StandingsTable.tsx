// Shared high-density scoreboard table for both final standings browsing (`BoardView`)
// and live / post-contest Local VP (`VpView`).
// Design system rules:
// - `tabular-nums` for all ranks, solve counts, penalties, solve rates, and timestamps.
// - Never concatenate metadata with `·` or `|`; use spacing gaps or stacked lines.
// - Fixed-height single-line badges/cells explicitly declare `numberOfLines: 1, textOverflow: "ellipsis"`.

import { Scroll, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { Btn, TruncText } from "../kit";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import { formatBoardCellPrimary, formatSolveRate } from "./infoLogic";
import type { BoardMedal, BoardProblemCell, BoardRow, BoardStandings } from "./types";

const PAGE_SIZE = 100;
const COL_RANK_W = 48;
const COL_TEAM_W = 220;
const COL_SOLVED_W = 48;
const COL_PENALTY_W = 60;
const COL_PROB_W = 56;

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

export function medalAccentStyle(medal: BoardMedal | null | undefined): { bg: string; fg: string } | null {
  switch (medal) {
    case "gold":
      return { bg: "rgba(217, 155, 18, 0.16)", fg: "#b57b00" };
    case "silver":
      return { bg: "rgba(130, 145, 165, 0.18)", fg: "#5b697a" };
    case "bronze":
      return { bg: "rgba(184, 108, 52, 0.16)", fg: "#9a5422" };
    default:
      return null;
  }
}

function cellAppearance(cell: BoardProblemCell): { bg?: string; fgClass: string; bold?: boolean } {
  switch (cell.status) {
    case "first_blood":
      return { bg: "rgba(16, 185, 129, 0.24)", fgClass: "text-foreground", bold: true };
    case "accepted":
      return { bg: "rgba(34, 197, 94, 0.14)", fgClass: "text-foreground", bold: true };
    case "frozen":
      return { bg: "rgba(59, 130, 246, 0.15)", fgClass: "text-primary", bold: true };
    case "attempted":
      return { bg: "rgba(239, 68, 68, 0.12)", fgClass: "text-destructive" };
    default:
      return { fgClass: "text-muted-foreground" };
  }
}

function StandingsRowView(props: {
  row: BoardRow;
  pinned?: boolean;
  selected?: boolean;
  onSelectTeam?: (row: BoardRow) => void;
}) {
  const row = props.row;
  const medalColors = medalAccentStyle(row.medal);
  const clickable = Boolean(props.onSelectTeam && !row.is_virtual);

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
              : "border-b border-border hover:bg-muted/40"
      }
      style={{
        flexDirection: "row",
        alignItems: "center",
        minHeight: 44,
        paddingVertical: SPACE[4],
        paddingHorizontal: SPACE[8],
        gap: SPACE[4],
      }}
      onPress={clickable ? () => props.onSelectTeam?.(row) : undefined}
    >
      {/* Rank + medal tint */}
      <View style={{ width: COL_RANK_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <View
          style={{
            minWidth: CONTROL.md,
            height: CONTROL.sm,
            paddingHorizontal: SPACE[6],
            borderRadius: RADIUS.xs,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: medalColors?.bg,
          }}
        >
          <Text
            style={{
              fontSize: FONT_SIZE.caption,
              fontWeight: medalColors || row.is_virtual ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
              fontVariant: ["tabular-nums"],
              color: medalColors?.fg,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
            class={medalColors ? undefined : "text-foreground"}
          >
            {row.rank != null ? String(row.rank) : "—"}
          </Text>
        </View>
      </View>

      {/* Team name & organization (stacked, no `·` separator) */}
      <View style={{ width: COL_TEAM_W, minWidth: COL_TEAM_W, flexShrink: 0, gap: SPACE[2], paddingRight: SPACE[8] }}>
        <TruncText
          style={{
            fontSize: FONT_SIZE.caption,
            lineHeight: LINE_HEIGHT.caption,
            fontWeight: row.is_virtual ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class={row.is_virtual ? "text-primary" : "text-foreground"}
        >
          {row.team_name}
        </TruncText>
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

      {/* Solved count */}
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

      {/* Penalty */}
      <View style={{ width: COL_PENALTY_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <Text
          style={{
            fontSize: FONT_SIZE.caption,
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class="text-secondary-foreground"
        >
          {String(row.penalty_minutes)}
        </Text>
      </View>

      {/* Problem cells */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
        {row.cells.map((cell) => {
          const style = cellAppearance(cell);
          const primary = formatBoardCellPrimary(cell);
          const timeText =
            (cell.status === "accepted" || cell.status === "first_blood") && cell.ac_time_minutes != null
              ? String(cell.ac_time_minutes)
              : "";
          return (
            <View
              style={{
                width: COL_PROB_W,
                height: CONTROL.lg,
                borderRadius: RADIUS.xs,
                backgroundColor: style.bg,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: SPACE[2],
                flexShrink: 0,
              }}
            >
              {primary ? (
                <Text
                  style={{
                    fontSize: FONT_SIZE.caption,
                    lineHeight: 14,
                    fontWeight: style.bold ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                    fontVariant: ["tabular-nums"],
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                  class={style.fgClass}
                >
                  {primary}
                </Text>
              ) : null}
              {timeText ? (
                <Text
                  style={{
                    fontSize: FONT_SIZE.micro,
                    lineHeight: 12,
                    fontVariant: ["tabular-nums"],
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                  class="text-muted-foreground"
                >
                  {timeText}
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
  selectedTeamId?: string | null;
  pinnedVirtualRow?: BoardRow | null;
  onSelectTeam?: (row: BoardRow) => void;
}) {
  const visibleLimit = signal(PAGE_SIZE);
  const rows = () => props.standings.rows;
  const shownRows = () => rows().slice(0, visibleLimit());
  const hasMore = () => rows().length > visibleLimit();
  const minTableWidth = () =>
    COL_RANK_W +
    COL_TEAM_W +
    COL_SOLVED_W +
    COL_PENALTY_W +
    props.standings.problem_stats.length * (COL_PROB_W + SPACE[4]) +
    SPACE[32];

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
              height: 44,
              paddingHorizontal: SPACE[8],
              gap: SPACE[4],
              flexShrink: 0,
            }}
          >
            <View style={{ width: COL_RANK_W, alignItems: "center" }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.rank")}
              </Text>
            </View>
            <View style={{ width: COL_TEAM_W, minWidth: COL_TEAM_W }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.team")}
              </Text>
            </View>
            <View style={{ width: COL_SOLVED_W, alignItems: "center" }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.solved")}
              </Text>
            </View>
            <View style={{ width: COL_PENALTY_W, alignItems: "center" }}>
              <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-muted-foreground">
                {t("info.board.col.penalty")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              {props.standings.problem_stats.map((stat) => (
                <View
                  style={{ width: COL_PROB_W, alignItems: "center", justifyContent: "center", flexShrink: 0 }}
                >
                  <Text
                    style={{
                      fontSize: FONT_SIZE.caption,
                      lineHeight: 14,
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
                      lineHeight: 12,
                      fontVariant: ["tabular-nums"],
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                    class="text-muted-foreground"
                  >
                    {formatSolveRate(stat.solve_rate)}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Pinned Virtual Team Row */}
          {props.pinnedVirtualRow ? (
            <StandingsRowView row={props.pinnedVirtualRow} pinned />
          ) : null}

          {/* Scrollable Team Rows */}
          <Scroll style={{ flex: 1, minHeight: 0 }}>
            <View style={{ flexDirection: "column" }}>
              {shownRows().map((row) => (
                <StandingsRowView
                  row={row}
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
