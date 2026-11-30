// "标签" block of the overview's 难度与标签 section (Phase 8F-Refine O-5): cross-platform tag
// table with a single solved-count column (no average difficulty, R-1; no rating thresholds).
// The first 10 rows show by default; 「显示全部 N 个」 expands in place. A row drills into 提交.
// Internal OJ tags (e.g. `*special`) stay hidden and tags map to concise Chinese in zh-CN.

import { computed, signal, Text, View } from "nsh";
import { t } from "../i18n";
import { FOCUS_RING, TruncText } from "../kit";
import { SectionEmpty } from "../layout";
import { isEn } from "./locale";
import { SubTitle } from "./OverviewSection";
import { formatTagLabel, isHiddenInternalTag, type TagStat } from "./types";

import { colorTransition, CONTROL, RADIUS, SPACE, TYPE } from "../tokens";

const DEFAULT_ROWS = 10;

export function TagDistributionCard(props: { tags: readonly TagStat[]; onSelectTag: (tag: string) => void }) {
  const expanded = signal(false);
  const visible = computed(() => props.tags.filter((x) => !isHiddenInternalTag(x.tag)));
  const shown = computed(() => (expanded() ? visible() : visible().slice(0, DEFAULT_ROWS)));

  return (
    <View testID="training-tags-card" style={{ flex: 1, minWidth: 280, gap: SPACE[12] }}>
      <SubTitle title={t("training.tags.title")} />
      <If when={visible().length > 0} else={<SectionEmpty message={t("training.tags.empty")} style={{ height: 120 }} />}>
        <View style={{ gap: SPACE[2] }}>
          <Each of={shown()} key={(x) => x.tag}>
            {(x) => (
              <View
                testID={`training-tag-${x().tag}`}
                onPress={() => props.onSelectTag(x().tag)}
                class={`hover:bg-muted ${FOCUS_RING}`}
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
                  style={[TYPE.caption, { flex: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                  class="text-secondary-foreground"
                >
                  {formatTagLabel(x().tag, isEn())}
                </TruncText>
                <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-foreground">
                  {String(x().ac_count)}
                </Text>
              </View>
            )}
          </Each>
          <If when={!expanded() && visible().length > DEFAULT_ROWS}>
            <View
              testID="training-tags-show-all"
              onPress={() => expanded.set(true)}
              class={`hover:bg-muted ${FOCUS_RING}`}
              style={{
                height: CONTROL.sm,
                justifyContent: "center",
                paddingLeft: SPACE[6],
                paddingRight: SPACE[6],
                borderRadius: RADIUS.sm,
                alignSelf: "flex-start",
                ...colorTransition(),
              }}
            >
              <Text style={TYPE.caption} class="text-ring">
                {t("training.tags.showAll", { count: visible().length })}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
