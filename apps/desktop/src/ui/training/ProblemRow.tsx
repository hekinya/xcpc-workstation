// Shared problem row (8D §5.1) for problem sheets, the skill inspector and domain recommendations:
//   ○  P1000  Title            note        Optional   (hover / focus: library action)
// No divider lines: rows are separated by height; hover highlights the whole row.

import { signal, Text, View } from "nsh";
import { Icon } from "../Icon";
import { resolveLocalized, t, type LocalizedText } from "../i18n";
import { Chip, FOCUS_RING, IconBtn, RatingBadge, tip, TruncText } from "../kit";
import { colorTransition, CONTROL, RADIUS, SPACE, TYPE } from "../tokens";

export interface ProblemRowItem {
  platform?: string | null;
  problem_key?: string | null;
  problem_id?: string | null;
  title: string;
  url?: string | null;
  rating?: number | null;
  required: boolean;
  note?: LocalizedText | null;
  solved: boolean;
  solved_by_oj?: boolean;
  library_problem_id?: string | null;
  has_editorial?: boolean;
}

/** Row heights (8D §5.1): 36 in lists, a compact 32 in the narrow inspector. */
export const PROBLEM_ROW_H = CONTROL.lg + SPACE[4];
export const PROBLEM_ROW_DENSE_H = CONTROL.lg;

export function ProblemRow(props: {
  item: ProblemRowItem;
  testID: string;
  /** Narrow contexts (inspector): caption type, no note. */
  dense?: boolean;
  readOnly?: boolean;
  onToggleAc?: () => void;
  onOpenExternal?: (url: string) => void;
  onOpenLibrary?: (problemId: string) => void;
  onIngest?: () => void;
}) {
  const focusWithin = signal(false);
  const item = () => props.item;
  const keyLabel = () => item().problem_key ?? item().problem_id ?? "";
  const synced = () => item().solved && item().solved_by_oj === true;
  const canToggle = () => !props.readOnly && !synced() && !!props.onToggleAc;
  const noteText = () => (props.dense ? "" : resolveLocalized(item().note));
  const openTitle = () => {
    const it = item();
    if (it.url) props.onOpenExternal?.(it.url);
    else if (it.library_problem_id) props.onOpenLibrary?.(it.library_problem_id);
  };
  const hasTrailing = () =>
    (!!item().library_problem_id && !!props.onOpenLibrary) ||
    (!item().library_problem_id && !!props.onIngest && !props.readOnly);

  return (
    <View
      testID={props.testID}
      onFocusIn={() => focusWithin.set(true)}
      onFocusOut={() => focusWithin.set(false)}
      class="group hover:bg-muted"
      style={{
        height: props.dense ? PROBLEM_ROW_DENSE_H : PROBLEM_ROW_H,
        paddingLeft: SPACE[4],
        paddingRight: SPACE[4],
        borderRadius: RADIUS.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[8],
        ...colorTransition(),
      }}
    >
      <View
        testID={`${props.testID}-ac`}
        disabled={!canToggle()}
        onPress={canToggle() ? () => props.onToggleAc?.() : undefined}
        tooltip={tip(
          synced()
            ? t("training.sheets.syncedAc")
            : item().solved
              ? t("training.sheets.undoAc")
              : t("training.sheets.markAc"),
        )}
        class={canToggle() ? `hover:bg-accent ${FOCUS_RING}` : ""}
        style={{
          width: CONTROL.sm,
          height: CONTROL.sm,
          borderRadius: RADIUS.xs,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          ...colorTransition(),
        }}
      >
        <Icon
          name={item().solved ? "circleCheck" : "circle"}
          size="sm"
          tone={item().solved ? "primary" : "muted-foreground"}
        />
      </View>

      <If when={keyLabel()}>
        <Text
          style={[TYPE.caption, { fontVariant: ["tabular-nums"], flexShrink: 0 }]}
          class="text-muted-foreground"
        >
          {keyLabel()}
        </Text>
      </If>

      <View
        onPress={item().url || item().library_problem_id ? openTitle : undefined}
        class={item().url || item().library_problem_id ? `${FOCUS_RING}` : ""}
        style={{ flexShrink: 1, minWidth: 0, borderRadius: RADIUS.xs, cursor: item().url ? "pointer" : undefined }}
      >
        <TruncText
          style={[props.dense ? TYPE.caption : TYPE.body, { numberOfLines: 1, textOverflow: "ellipsis" }]}
          class={item().solved ? "text-muted-foreground" : "text-foreground"}
        >
          {item().title || keyLabel()}
        </TruncText>
      </View>

      <View style={{ flex: 1, minWidth: 0 }}>
        <If when={noteText()}>
          <TruncText
            style={[TYPE.caption, { numberOfLines: 1, textOverflow: "ellipsis" }]}
            class="text-muted-foreground"
          >
            {noteText()}
          </TruncText>
        </If>
      </View>

      <If when={item().rating != null}>
        <RatingBadge rating={item().rating} platform={item().platform} />
      </If>

      <If when={!item().required}>
        <Text style={[TYPE.micro, { flexShrink: 0 }]} class="text-muted-foreground">
          {t("training.sheets.optionalTag")}
        </Text>
      </If>

      <If when={hasTrailing()}>
        <View
          class={focusWithin() ? "" : "opacity-0 group-hover:opacity-100"}
          style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}
        >
          <If
            when={item().library_problem_id && props.onOpenLibrary}
            else={
              <IconBtn
                testID={`${props.testID}-ingest`}
                icon="plus"
                size="sm"
                tooltip={tip(t("training.submissions.ingest"))}
                onPress={() => props.onIngest?.()}
              />
            }
          >
            <Chip
              label={item().has_editorial ? t("training.progression.hasEditorial") : t("training.submissions.open")}
              onPress={() => props.onOpenLibrary?.(item().library_problem_id!)}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

