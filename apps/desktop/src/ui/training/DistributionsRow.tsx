// Tag distribution card on the Overview tab (Phase 8E B-2 & §5):
// Difficulty distribution is now merged into the unified "Difficulty" card (`DifficultyTrendCard`).
// Hides internal OJ tags (e.g. `*special`) and maps tags to concise Chinese labels in zh-CN.

import { computed, Text, View } from "nsh";
import { t } from "../i18n";
import { FOCUS_RING, TruncText } from "../kit";
import { FilterEmpty, SectionEmpty } from "../layout";
import { cardShadow, token } from "../theme";
import { isEn, zhEn } from "./locale";
import { formatTagLabel, isHiddenInternalTag, type TagStat } from "./types";

import { CONTROL, FONT_SIZE, FONT_WEIGHT, RADIUS, SPACE } from "../tokens";
const TAG_MIN_OPTIONS: readonly { value: number | null; labelKey: "all" | "1600" | "1900" | "2200" }[] = [
  { value: null, labelKey: "all" },
  { value: 1600, labelKey: "1600" },
  { value: 1900, labelKey: "1900" },
  { value: 2200, labelKey: "2200" },
];

export function TagDistributionCard(props: {
  tags: readonly TagStat[];
  tagMinRating: number | null;
  onTagMinRatingChange: (min: number | null) => void;
  onSelectTag: (tag: string, minRating: number | null) => void;
}) {
  const visibleTags = computed(() =>
    props.tags.filter((x) => !isHiddenInternalTag(x.tag)).slice(0, 14),
  );
  const maxTagAc = computed(() => Math.max(1, ...visibleTags().map((x) => x.ac_count)));

  return (
    <View
      testID="training-tags-card"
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
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: SPACE[8] }}>
        <Text style={{ fontSize: FONT_SIZE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
          {t("training.tags.title")}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
          <Each of={TAG_MIN_OPTIONS} key={(o) => o.labelKey}>
            {(opt) => {
              const active = () => props.tagMinRating === opt().value;
              return (
                <View
                  testID={`training-tag-min-${opt().labelKey}`}
                  onPress={() => props.onTagMinRatingChange(opt().value)}
                  class={active() ? `bg-accent border border-border ${FOCUS_RING}` : `border border-transparent hover:bg-muted ${FOCUS_RING}`}
                  style={{ height: CONTROL.sm, paddingLeft: SPACE[8], paddingRight: SPACE[8], borderRadius: RADIUS.xs, justifyContent: "center" }}
                >
                  <Text
                    style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], fontWeight: FONT_WEIGHT.semibold }}
                    class={active() ? "text-foreground" : "text-secondary-foreground"}
                  >
                    {opt().value === null ? t("training.tags.filterAll") : `≥${opt().value}`}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      <If
        when={visibleTags().length > 0}
        else={
          <If
            when={props.tagMinRating !== null}
            else={<SectionEmpty message={t("training.tags.empty")} style={{ minHeight: 140 }} />}
          >
            <FilterEmpty
              message={t("training.tags.empty")}
              onClear={() => props.onTagMinRatingChange(null)}
              style={{ minHeight: 140 }}
            />
          </If>
        }
      >
        <View style={{ gap: SPACE[6] }}>
          <View
            testID="training-tags-header"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE[8],
              paddingLeft: SPACE[6],
              paddingRight: SPACE[6],
              height: 18, // token-exempt: compact chart bar height
            }}
          >
            <Text style={{ width: 112, fontSize: FONT_SIZE.micro }} class="text-muted-foreground">
              {zhEn("标签", "Tag")}
            </Text>
            <View style={{ flex: 1 }} />
            <Text style={{ width: 44, textAlign: "right", fontSize: FONT_SIZE.micro, numberOfLines: 1 }} class="text-muted-foreground">
              {zhEn("过题", "Solved")}
            </Text>
            <Text style={{ width: 42, textAlign: "right", fontSize: FONT_SIZE.micro }} class="text-muted-foreground">
              {zhEn("均难", "Avg")}
            </Text>
          </View>
          <Each of={visibleTags()} key={(item) => item.tag}>
            {(item) => {
              const pct = () => Math.max(4, Math.round((item().ac_count / maxTagAc()) * 100));
              const avgColor = () => token("secondary-foreground");
              return (
                <View
                  testID={`training-tag-${item().tag}`}
                  onPress={() => props.onSelectTag(item().tag, props.tagMinRating)}
                  class={`hover:bg-muted/70 rounded-[6px] ${FOCUS_RING}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: SPACE[8],
                    paddingLeft: SPACE[6],
                    paddingRight: SPACE[6],
                    height: CONTROL.sm,
                  }}
                >
                  <TruncText
                    style={{
                      width: 112,
                      fontSize: FONT_SIZE.caption,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                    class="text-foreground"
                  >
                    {formatTagLabel(item().tag, isEn())}
                  </TruncText>
                  <View style={{ flex: 1, height: 10, borderRadius: RADIUS.xs, overflow: "hidden" }} class="bg-muted">
                    <View
                      style={{
                        width: `${pct()}%`,
                        height: 10,
                        borderRadius: RADIUS.xs,
                      }}
                      class="bg-primary"
                    />
                  </View>
                  <Text
                    style={{ width: 44, textAlign: "right", fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], numberOfLines: 1 }}
                    class="text-secondary-foreground"
                  >
                    {String(item().ac_count)}
                  </Text>
                  <Text
                    style={{
                      width: 42,
                      textAlign: "right",
                      fontSize: FONT_SIZE.caption,
                      fontVariant: ["tabular-nums"],
                      color: item().avg_rating != null ? avgColor() : undefined,
                    }}
                    class={item().avg_rating != null ? undefined : "text-muted-foreground"}
                  >
                    {item().avg_rating != null ? String(item().avg_rating) : ""}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}

export { TagDistributionCard as DistributionsRow };
