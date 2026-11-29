//「成长 → 技能树」Zero-jitter 3-pane Blueprint DAG (Spec §6.2–6.3):
// - Left 188px domain rail (overall progress + scrollable domains)
// - Center dot-grid horizontal DAG canvas (GPU transform pan/zoom, static compositor-shifted dot grid,
//   cubic Bézier edges, bidirectional hover chain highlight, full-perimeter stepped border node cards,
//   top-left minimal legend capsule, bottom-center frosted zoom HUD)
// - Right 296px fixed inspector (auto animated overlay drawer with backdrop dismiss on narrow widths;
//   Esc returns to domain overview)

import {
  Canvas,
  colorScheme,
  computed,
  effect,
  Scroll,
  signal,
  Text,
  View,
  type ViewStyle,
} from "nsh";
import { Icon } from "../Icon";
import { resolveLocalized, t } from "../i18n";
import { Btn, Chip, FOCUS_RING, IconBtn, RatingBadge, Segmented, tip, TruncText } from "../kit";
import { PageLoading } from "../layout";
import { ratingTier } from "../logic";
import { cardShadow, popoverShadow, skillTreePalette, tierColor, token } from "../theme";
import {
  colorTransition,
  CONTROL,
  FONT_WEIGHT,
  hoverHighlightTransition,
  panelTransform,
  panelTransition,
  RADIUS,
  SPACE,
  TYPE,
} from "../tokens";
import {
  computeChainHighlight,
  computeFitTransform,
  DAG_NODE_H,
  DAG_NODE_W,
  layoutDomainDag,
  zoomAtPoint,
  type DagTransform,
  type MasteryLevel,
  type SkillDomainState,
  type SkillManualStatus,
  type SkillNodeState,
  type TrainingProgression,
} from "./progressionLogic";

const DOMAIN_RAIL_W = 188;
const INSPECTOR_W = 296;
const NARROW_BREAKPOINT = 900;
const DOT_GRID_STEP = 20;

function levelDisplayLabel(level: MasteryLevel, selfAssessed: boolean): string {
  if (selfAssessed && level === "mastered") {
    return t("training.progression.levelSelfAssessed");
  }
  switch (level) {
    case "untouched":
      return t("training.progression.levelUntouched");
    case "learning":
      return t("training.progression.levelLearning");
    case "novice":
      return t("training.progression.levelNovice");
    case "proficient":
      return t("training.progression.levelProficient");
    case "mastered":
      return t("training.progression.levelMastered");
  }
}

function masteryFilledDots(level: MasteryLevel): number {
  switch (level) {
    case "novice":
      return 1;
    case "proficient":
      return 2;
    case "mastered":
      return 3;
    default:
      return 0;
  }
}

/** Theme-aware full-perimeter stepped border styles for skill node cards (Spec §6.3). */
function nodeCardSurfaceStyle(node: SkillNodeState, selected: boolean): ViewStyle {
  const pal = skillTreePalette();
  const teal = token("primary");
  const amber = token("chart-4");

  let borderWidth = 1;
  let borderStyle: "solid" | "dashed" = "solid";
  let borderColor = token("border");
  let backgroundColor = token("card");
  let boxShadow = cardShadow();

  if (node.level === "mastered" && !node.self_assessed) {
    borderWidth = 1.5;
    borderColor = pal.tealDeep;
    boxShadow = `inset 0 0 0 1px ${pal.tealInner}, ${cardShadow()}`;
  } else if (node.level === "mastered" && node.self_assessed) {
    borderWidth = 1;
    borderColor = token("input");
  } else if (node.level === "proficient") {
    borderWidth = 1.25;
    borderColor = teal;
  } else if (node.level === "novice") {
    borderWidth = 1;
    borderColor = pal.tealLight;
  } else if (node.level === "learning") {
    borderWidth = 1.25;
    borderColor = amber;
  } else if (node.recommended_next) {
    borderWidth = 1.25;
    borderStyle = "dashed";
    borderColor = pal.tealSoft;
  } else {
    borderWidth = 1;
    borderColor = token("border");
    backgroundColor = pal.untouchedBg;
    boxShadow = "none";
  }

  if (selected) {
    borderStyle = "solid";
    borderColor = teal;
    boxShadow = `0 0 0 2px ${teal}`;
  }

  return {
    borderWidth,
    borderStyle,
    borderColor,
    backgroundColor,
    boxShadow,
  };
}

function SkillNodeCard(props: {
  node: SkillNodeState;
  x: number;
  y: number;
  selected: boolean;
  dimmed: boolean;
  onSelect: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const n = () => props.node;
  const filled = () => masteryFilledDots(n().level);
  const surface = () => nodeCardSurfaceStyle(n(), props.selected);
  const ratingDotColor = () =>
    n().max_rating != null ? tierColor(ratingTier(n().max_rating)) : undefined;

  return (
    <View
      testID={`skill-node-${n().id}`}
      onPress={() => props.onSelect()}
      onMouseEnter={() => props.onHoverChange(true)}
      onMouseLeave={() => props.onHoverChange(false)}
      class={FOCUS_RING}
      style={{
        position: "absolute",
        left: props.x,
        top: props.y,
        width: DAG_NODE_W,
        height: DAG_NODE_H,
        borderRadius: RADIUS.md,
        paddingLeft: SPACE[12],
        paddingRight: SPACE[12],
        paddingTop: SPACE[8],
        paddingBottom: SPACE[8],
        justifyContent: "space-between",
        cursor: "pointer",
        opacity: props.dimmed ? 0.28 : 1,
        ...hoverHighlightTransition(),
        ...surface(),
      }}
    >
      {/* Row 1: Node name (TYPE.body semibold) + right micro icon (verified snippet </>, self-assessed check, or proven diamond) */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[6] }}>
        <TruncText
          style={{
            ...TYPE.body,
            fontWeight: FONT_WEIGHT.semibold,
            flex: 1,
            minWidth: 0,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
          class={n().level === "untouched" && !n().recommended_next ? "text-secondary-foreground" : "text-foreground"}
        >
          {resolveLocalized(n().name) || n().id}
        </TruncText>

        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
          <If when={n().verified_snippets.length > 0}>
            <Icon name="code" size="sm" tone="primary" />
          </If>
          <If when={n().self_assessed && n().level === "mastered"}>
            <Icon name="check" size="sm" tone="secondary-foreground" />
          </If>
          <If when={!n().self_assessed && n().level === "mastered"}>
            <View
              testID={`skill-node-diamond-${n().id}`}
              style={{
                width: 6,
                height: 6,
                borderRadius: 1, // token-exempt: 6px mastery diamond
                backgroundColor: skillTreePalette().tealDeep,
                transform: "rotate(45deg)",
              }}
            />
          </If>
        </View>
      </View>

      {/* Row 2: Bottom-left 3 mastery dots (or amber dot + Learning) + bottom-right compact tabular stats */}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[6] }}>
        <If
          when={n().level === "learning"}
          else={
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              <Each of={[0, 1, 2]} key={(i) => String(i)}>
                {(idx) => {
                  const isFilled = () => idx() < filled();
                  const isSelf = () => n().self_assessed && n().level === "mastered";
                  return (
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: RADIUS.full,
                        borderWidth: 1,
                        borderColor: isSelf()
                          ? token("secondary-foreground")
                          : isFilled()
                            ? token("primary")
                            : token("input"),
                        backgroundColor:
                          isFilled() && !isSelf() ? token("primary") : "transparent",
                      }}
                    />
                  );
                }}
              </Each>
            </View>
          }
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: RADIUS.full,
                backgroundColor: token("chart-4"),
              }}
            />
            <Text style={TYPE.micro} class="text-chart-4">
              {t("training.progression.levelLearning")}
            </Text>
          </View>
        </If>

        {/* Bottom-right stats: N solves + 5px rating dot + max rating; blank if 0 solves; "Next" if recommended_next */}
        <If
          when={n().solves > 0}
          else={
            <If when={n().recommended_next}>
              <Text style={[TYPE.micro, { flexShrink: 0 }]} class="text-primary">
                {t("training.progression.nextBadge")}
              </Text>
            </If>
          }
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
            <Text
              style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]}
              class="text-muted-foreground"
            >
              {t("training.progression.solvesCount", { count: n().solves })}
            </Text>
            <If when={n().max_rating != null}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[2] }}>
                <View
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: RADIUS.full,
                    backgroundColor: ratingDotColor()!,
                  }}
                />
                <Text
                  style={[TYPE.micro, { fontVariant: ["tabular-nums"], color: ratingDotColor()! }]}
                >
                  {String(n().max_rating)}
                </Text>
              </View>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}

export function SkillTreePane(props: {
  progression: TrainingProgression | undefined;
  selectedDomainId: string;
  selectedNodeId: string | null;
  readOnly?: boolean;
  onSelectDomain: (domainId: string) => void;
  onSelectNode: (nodeId: string | null) => void;
  onSetNodeStatus: (nodeId: string, status: SkillManualStatus) => void;
  onDrilldownNode: (node: SkillNodeState) => void;
  onOpenSnippet?: (slug: string) => void;
  onOpenProblemEditorial?: (problemId: string) => void;
}) {
  const paneWidth = signal(1120);
  const canvasSize = signal({ width: 640, height: 480 });
  const transform = signal<DagTransform>({ scale: 1, tx: 24, ty: 24 });
  const hoveredNodeId = signal<string | null>(null);
  const dragging = signal(false);
  let pointerDown = false;
  let dragOrigin = { x: 0, y: 0, tx: 0, ty: 0 };
  let lastFitKey = "";

  const narrowMode = computed(() => paneWidth() < NARROW_BREAKPOINT);

  const domains = computed(() => props.progression?.domains ?? []);
  const allNodes = computed(() => props.progression?.nodes ?? []);

  const nodeById = computed(() => {
    const m = new Map<string, SkillNodeState>();
    for (const n of allNodes()) m.set(n.id, n);
    return m;
  });

  const activeDomain = computed<SkillDomainState | undefined>(() => {
    const list = domains();
    return list.find((d) => d.id === props.selectedDomainId) ?? list[0];
  });

  const domainNodes = computed(() => {
    const dom = activeDomain();
    if (!dom) return [];
    return allNodes().filter((n) => n.domain === dom.id);
  });

  const dagLayout = computed(() => layoutDomainDag(domainNodes()));

  const chain = computed(() => computeChainHighlight(domainNodes(), hoveredNodeId()));

  const selectedNode = computed(() =>
    props.selectedNodeId ? nodeById().get(props.selectedNodeId) : undefined,
  );

  const domainRecommended = computed(() =>
    domainNodes().filter((n) => n.recommended_next),
  );

  const fitCanvas = () => {
    const lay = dagLayout();
    const vp = canvasSize();
    transform.set(computeFitTransform(lay.width, lay.height, vp.width, vp.height));
  };

  // Auto-fit when switching domain or initial layout stabilizes.
  effect(() => {
    const domId = activeDomain()?.id ?? "";
    const vp = canvasSize();
    const lay = dagLayout();
    if (!domId || vp.width <= 0 || vp.height <= 0) return;
    const key = `${domId}:${lay.nodes.length}:${Math.round(vp.width / 20)}:${Math.round(vp.height / 20)}`;
    if (key !== lastFitKey) {
      lastFitKey = key;
      transform.set(computeFitTransform(lay.width, lay.height, vp.width, vp.height));
    }
  });

  const stepZoom = (factor: number) => {
    const vp = canvasSize();
    transform.set(
      zoomAtPoint(transform(), transform().scale * factor, vp.width / 2, vp.height / 2),
    );
  };

  const manualStatusItems = computed(() => [
    { value: "auto" as const, label: t("training.progression.manualAuto"), testID: "skill-manual-auto" },
    { value: "learning" as const, label: t("training.progression.manualLearning"), testID: "skill-manual-learning" },
    { value: "mastered" as const, label: t("training.progression.manualMastered"), testID: "skill-manual-mastered" },
  ]);

  const nextGapText = (node: SkillNodeState): string | null => {
    const gap = node.next_level_gap;
    if (!gap) return null;
    const targetName = levelDisplayLabel(gap.target_level, false);
    if (gap.solves_needed > 0 && gap.rating_needed != null) {
      return gap.solves_needed === 1
        ? t("training.progression.nextGapBothOne", {
            level: targetName,
            rating: gap.rating_needed,
          })
        : t("training.progression.nextGapBoth", {
            level: targetName,
            solves: gap.solves_needed,
            rating: gap.rating_needed,
          });
    }
    if (gap.solves_needed > 0) {
      return gap.solves_needed === 1
        ? t("training.progression.nextGapSolvesOne", { level: targetName })
        : t("training.progression.nextGapSolves", {
            level: targetName,
            solves: gap.solves_needed,
          });
    }
    if (gap.rating_needed != null) {
      return t("training.progression.nextGapRating", {
        level: targetName,
        rating: gap.rating_needed,
      });
    }
    return null;
  };

  const summary = () => props.progression?.tree_summary;
  const overallPct = () => {
    const s = summary();
    if (!s || s.total_nodes <= 0) return 0;
    return Math.min(100, Math.round((s.lit_nodes / s.total_nodes) * 100));
  };

  const jumpToPrereq = (prereqId: string) => {
    const target = nodeById().get(prereqId);
    if (!target) return;
    if (target.domain !== activeDomain()?.id) {
      props.onSelectDomain(target.domain);
    }
    props.onSelectNode(target.id);
  };

  // GPU modulo translation for static dot-grid canvas (zero per-frame canvas re-rasterization on pan/zoom)
  const dotGridTransform = () => {
    const tr = transform();
    const ox = ((tr.tx % DOT_GRID_STEP) + DOT_GRID_STEP) % DOT_GRID_STEP - DOT_GRID_STEP;
    const oy = ((tr.ty % DOT_GRID_STEP) + DOT_GRID_STEP) % DOT_GRID_STEP - DOT_GRID_STEP;
    return `translate(${ox}px, ${oy}px)`;
  };

  const inspectorBody = () => (
    <Scroll
      smoothWheel
      testID="skill-inspector-scroll"
      style={{ flex: 1, minHeight: 0 }}
      contentStyle={{ padding: SPACE[16], gap: SPACE[16], paddingBottom: SPACE[24] }}
    >
      <If
        when={selectedNode()}
        else={
          /* Domain Overview (when no node is selected) */
          <View testID="skill-inspector-domain-overview" style={{ gap: SPACE[16] }}>
            <If when={activeDomain()}>
              {(dom) => (
                <View style={{ gap: SPACE[8] }}>
                  <Text style={TYPE.strong} class="text-foreground">
                    {resolveLocalized(dom().name) || dom().id}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
                    <Chip
                      label={t("training.progression.domainCoverage", {
                        lit: dom().lit_nodes,
                        total: dom().total_nodes,
                      })}
                    />
                    <If when={dom().verified_snippets > 0}>
                      <Chip
                        label={t("training.progression.domainSnippets", {
                          count: dom().verified_snippets,
                        })}
                      />
                    </If>
                    <If when={dom().unique_solves > 0}>
                      <Chip
                        label={t("training.progression.domainSolves", {
                          count: dom().unique_solves,
                        })}
                      />
                    </If>
                  </View>
                </View>
              )}
            </If>

            {/* Recommended Next flat rows */}
            <View style={{ gap: SPACE[8] }}>
              <Text style={TYPE.caption} class="text-muted-foreground">
                {t("training.progression.recommendedTitle")}
              </Text>
              <If
                when={domainRecommended().length > 0}
                else={
                  <Text style={TYPE.caption} class="text-muted-foreground">
                    {t("training.progression.recommendedEmpty")}
                  </Text>
                }
              >
                <View style={{ gap: SPACE[2] }}>
                  <Each of={domainRecommended()} key={(n) => n.id}>
                    {(rec) => (
                      <View
                        testID={`skill-recommended-card-${rec().id}`}
                        onPress={() => props.onSelectNode(rec().id)}
                        class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                        style={{
                          paddingLeft: SPACE[8],
                          paddingRight: SPACE[8],
                          paddingTop: SPACE[8],
                          paddingBottom: SPACE[8],
                          borderRadius: RADIUS.sm,
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE[8],
                          ...colorTransition(),
                        }}
                      >
                        <TruncText
                          style={[TYPE.body, { fontWeight: FONT_WEIGHT.semibold, flex: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                          class="text-foreground"
                        >
                          {resolveLocalized(rec().name) || rec().id}
                        </TruncText>
                        <Icon name="arrowRight" size="sm" tone="primary" />
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </View>
        }
      >
        {(sel) => (
          /* Selected Node Detail */
          <View testID="skill-inspector-node-detail" style={{ gap: SPACE[16] }}>
            {/* Header: Node name + mastery chip + close/back button */}
            <View style={{ gap: SPACE[6] }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
                <TruncText
                  style={[TYPE.strong, { flex: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                  class="text-foreground"
                >
                  {resolveLocalized(sel().name) || sel().id}
                </TruncText>
                <IconBtn
                  testID="skill-inspector-close"
                  icon="x"
                  size="sm"
                  tooltip={tip(t("training.progression.backToOverview"), "Escape")}
                  onPress={() => props.onSelectNode(null)}
                />
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
                <Chip
                  label={levelDisplayLabel(sel().level, sel().self_assessed)}
                  active={sel().level !== "untouched"}
                />
              </View>
            </View>

            {/* Manual status segmented control: [ Auto | Learning | Mastered ] */}
            <View style={{ gap: SPACE[6] }}>
              <Text style={TYPE.caption} class="text-muted-foreground">
                {t("training.progression.manualLabel")}
              </Text>
              <Segmented
                items={manualStatusItems()}
                value={sel().manual_status}
                onChange={(next) => props.onSetNodeStatus(sel().id, next)}
                itemWidth={82}
                disabled={props.readOnly}
              />
            </View>

            {/* Solves / Max rating (omitted when null) / Next-level gap */}
            <View
              class="border-t border-b border-border"
              style={{
                paddingTop: SPACE[12],
                paddingBottom: SPACE[12],
                gap: SPACE[8],
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <View style={{ gap: SPACE[2] }}>
                  <Text style={TYPE.caption} class="text-muted-foreground">
                    {t("training.progression.matchedSolves")}
                  </Text>
                  <Text style={[TYPE.strong, { fontVariant: ["tabular-nums"] }]} class="text-foreground">
                    {String(sel().solves)}
                  </Text>
                </View>
                <If when={sel().max_rating != null}>
                  <View style={{ alignItems: "flex-end", gap: SPACE[2] }}>
                    <Text style={TYPE.caption} class="text-muted-foreground">
                      {t("training.progression.maxRating")}
                    </Text>
                    <RatingBadge rating={sel().max_rating} />
                  </View>
                </If>
              </View>
              <If when={nextGapText(sel())}>
                {(gapHint) => (
                  <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-secondary-foreground">
                    {gapHint()}
                  </Text>
                )}
              </If>
            </View>

            {/* Prereq quick-jump chips */}
            <If when={sel().prereqs.length > 0}>
              <View style={{ gap: SPACE[6] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("training.progression.prereqsTitle")}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[6] }}>
                  <Each of={sel().prereqs} key={(id) => id}>
                    {(pid) => {
                      const pNode = () => nodeById().get(pid());
                      return (
                        <Chip
                          testID={`skill-prereq-pill-${pid()}`}
                          label={pNode() ? resolveLocalized(pNode()!.name) || pid() : pid()}
                          onPress={() => jumpToPrereq(pid())}
                        />
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>

            {/* Linked verified snippet flat rows */}
            <If when={sel().verified_snippets.length > 0}>
              <View style={{ gap: SPACE[6] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("training.progression.snippetsTitle")}
                </Text>
                <View style={{ gap: SPACE[2] }}>
                  <Each of={sel().verified_snippets} key={(s) => s.slug}>
                    {(snip) => (
                      <View
                        testID={`skill-snippet-card-${snip().slug}`}
                        onPress={() => props.onOpenSnippet?.(snip().slug)}
                        class={`hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                        style={{
                          paddingLeft: SPACE[8],
                          paddingRight: SPACE[8],
                          paddingTop: SPACE[6],
                          paddingBottom: SPACE[6],
                          borderRadius: RADIUS.sm,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[8],
                          ...colorTransition(),
                        }}
                      >
                        <Icon name="code" size="sm" tone="primary" />
                        <TruncText
                          style={[TYPE.caption, { flex: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                          class="text-foreground"
                        >
                          {snip().title || snip().slug}
                        </TruncText>
                        <Icon name="arrowRight" size="sm" tone="muted-foreground" />
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            </If>

            {/* Recent matched problems flat rows + one-click drill-down to Submissions */}
            <View style={{ gap: SPACE[8] }}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
                <Text style={TYPE.caption} class="text-muted-foreground">
                  {t("training.progression.recentProblemsTitle")}
                </Text>
                <Btn
                  testID="skill-view-submissions-btn"
                  label={t("training.progression.viewSubmissions")}
                  size="sm"
                  variant="ghost"
                  onPress={() => props.onDrilldownNode(sel())}
                />
              </View>
              <If
                when={sel().recent_problems.length > 0}
                else={
                  <Text style={TYPE.caption} class="text-muted-foreground">
                    {t("training.progression.recentProblemsEmpty")}
                  </Text>
                }
              >
                <View>
                  <Each of={sel().recent_problems.slice(0, 8)} key={(p) => `${p.platform}:${p.problem_key}`}>
                    {(prob) => (
                      <View
                        testID={`skill-recent-problem-${prob().problem_key}`}
                        class="border-b border-border"
                        style={{
                          paddingTop: SPACE[6],
                          paddingBottom: SPACE[6],
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: SPACE[6],
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
                          <TruncText
                            style={[TYPE.caption, { numberOfLines: 1, textOverflow: "ellipsis" }]}
                            class="text-foreground"
                          >
                            {prob().title || prob().problem_key}
                          </TruncText>
                          <Text
                            style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]}
                            class="text-muted-foreground"
                          >
                            {prob().solved_date}
                          </Text>
                        </View>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flexShrink: 0 }}>
                          <If when={prob().has_editorial && prob().library_problem_id}>
                            <Chip
                              label={t("training.progression.hasEditorial")}
                              onPress={() => props.onOpenProblemEditorial?.(prob().library_problem_id!)}
                            />
                          </If>
                          <If when={prob().rating != null}>
                            <RatingBadge rating={prob().rating} />
                          </If>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </View>
        )}
      </If>
    </Scroll>
  );

  return (
    <If
      when={props.progression !== undefined}
      else={<PageLoading active />}
    >
      <View
        testID="training-skill-tree-pane"
        focusable
        onKeyDown={(e) => {
          if (e.key === "Escape" && props.selectedNodeId) {
            props.onSelectNode(null);
          }
        }}
        onLayout={(e) => {
          if (e.bounds.size.width > 0 && Math.abs(e.bounds.size.width - paneWidth()) > 1) {
            paneWidth.set(e.bounds.size.width);
          }
        }}
        class="bg-card"
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: "row",
          overflow: "hidden",
        }}
      >
        {/* Left 188px Domain Rail */}
        <View
          testID="skill-domain-rail"
          class="bg-card border-r border-border"
          style={{
            width: DOMAIN_RAIL_W,
            flexShrink: 0,
            minHeight: 0,
            flexDirection: "column",
          }}
        >
          {/* Overall progress compact header */}
          <View
            testID="skill-overall-header"
            class="border-b border-border"
            style={{
              padding: SPACE[12],
              gap: SPACE[6],
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: SPACE[4] }}>
              <TruncText
                style={[TYPE.caption, { flex: 1, minWidth: 0, numberOfLines: 1, textOverflow: "ellipsis" }]}
                class="text-muted-foreground"
              >
                {t("training.progression.overallProgress")}
              </TruncText>
              <Text
                style={[TYPE.caption, { fontWeight: FONT_WEIGHT.semibold, fontVariant: ["tabular-nums"], flexShrink: 0 }]}
                class="text-foreground"
              >
                {`${summary()?.lit_nodes ?? 0} / ${summary()?.total_nodes ?? 0}`}
              </Text>
            </View>
            <View
              class="bg-muted"
              style={{
                height: 4,
                borderRadius: RADIUS.full,
                overflow: "hidden",
              }}
            >
              <View
                class="bg-primary"
                style={{
                  width: `${overallPct()}%`,
                  height: "100%",
                  borderRadius: RADIUS.full,
                }}
              />
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: SPACE[8] }}>
              <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
                {t("training.progression.countMastered", { count: summary()?.mastered_nodes ?? 0 })}
              </Text>
              <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
                {t("training.progression.countProficient", { count: summary()?.proficient_nodes ?? 0 })}
              </Text>
              <Text style={[TYPE.caption, { fontVariant: ["tabular-nums"] }]} class="text-muted-foreground">
                {t("training.progression.countNovice", { count: summary()?.novice_nodes ?? 0 })}
              </Text>
            </View>
          </View>

          {/* Domain list items (scrollable across all domains) */}
          <Scroll
            smoothWheel
            style={{ flex: 1, minHeight: 0 }}
            contentStyle={{ padding: SPACE[8], gap: SPACE[4] }}
          >
            <Each of={domains()} key={(d) => d.id}>
              {(dom) => {
                const active = () => dom().id === activeDomain()?.id;
                const pct = () =>
                  dom().total_nodes > 0
                    ? Math.min(100, Math.round((dom().lit_nodes / dom().total_nodes) * 100))
                    : 0;
                return (
                  <View
                    testID={`skill-domain-item-${dom().id}`}
                    onPress={() => {
                      props.onSelectDomain(dom().id);
                      props.onSelectNode(null);
                    }}
                    class={active() ? `bg-accent ${FOCUS_RING}` : `hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                    style={{
                      paddingLeft: SPACE[8],
                      paddingRight: SPACE[8],
                      paddingTop: SPACE[8],
                      paddingBottom: SPACE[8],
                      borderRadius: RADIUS.sm,
                      gap: SPACE[6],
                      ...colorTransition(),
                    }}
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[4] }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4], flex: 1, minWidth: 0 }}>
                        <TruncText
                          style={[
                            TYPE.body,
                            {
                              flexShrink: 1,
                              minWidth: 0,
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            },
                          ]}
                          class={active() ? "text-foreground" : "text-secondary-foreground"}
                        >
                          {resolveLocalized(dom().name) || dom().id}
                        </TruncText>
                        <If when={dom().has_recommended_next}>
                          <View
                            style={{
                              width: 5,
                              height: 5,
                              borderRadius: RADIUS.full,
                              flexShrink: 0,
                            }}
                            class="bg-primary"
                          />
                        </If>
                      </View>
                      <Text
                        style={[TYPE.caption, { fontVariant: ["tabular-nums"], flexShrink: 0 }]}
                        class="text-muted-foreground"
                      >
                        {`${dom().lit_nodes}/${dom().total_nodes}`}
                      </Text>
                    </View>
                    <View
                      class="bg-muted"
                      style={{
                        height: 3,
                        borderRadius: RADIUS.full,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        class="bg-primary"
                        style={{
                          width: `${pct()}%`,
                          height: "100%",
                          borderRadius: RADIUS.full,
                        }}
                      />
                    </View>
                  </View>
                );
              }}
            </Each>
          </Scroll>
        </View>

        {/* Center Dot-grid Blueprint DAG Canvas */}
        <View
          testID="skill-dag-canvas"
          class="bg-sidebar"
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            position: "relative",
            overflow: "hidden",
            cursor: dragging() ? "grabbing" : "grab",
          }}
          onLayout={(e) => {
            const w = e.bounds.size.width;
            const h = e.bounds.size.height;
            if (w > 0 && h > 0 && (Math.abs(w - canvasSize().width) > 1 || Math.abs(h - canvasSize().height) > 1)) {
              canvasSize.set({ width: w, height: h });
            }
          }}
          onPressDown={(e) => {
            pointerDown = true;
            const cur = transform();
            dragOrigin = { x: e.position.x, y: e.position.y, tx: cur.tx, ty: cur.ty };
          }}
          onMouseMove={(e) => {
            if (!pointerDown) return;
            const dx = e.position.x - dragOrigin.x;
            const dy = e.position.y - dragOrigin.y;
            if (!dragging() && Math.hypot(dx, dy) > 3) {
              dragging.set(true);
            }
            if (dragging()) {
              const cur = transform();
              transform.set({ scale: cur.scale, tx: dragOrigin.tx + dx, ty: dragOrigin.ty + dy });
            }
          }}
          onMouseUp={() => {
            pointerDown = false;
            if (dragging()) dragging.set(false);
          }}
          onPressUp={() => {
            pointerDown = false;
            if (dragging()) dragging.set(false);
          }}
          onMouseLeave={() => {
            pointerDown = false;
            if (dragging()) dragging.set(false);
          }}
          onWheel={(e) => {
            const cur = transform();
            const dy = e.delta.y;
            const factor = e.modifiers.control || e.modifiers.platform
              ? dy < 0 ? 1.12 : 1 / 1.12
              : dy < 0 ? 1.09 : 1 / 1.09;
            transform.set(zoomAtPoint(cur, cur.scale * factor, e.position.x, e.position.y));
          }}
          onPinch={(e) => {
            const cur = transform();
            const factor = Math.max(0.5, 1 + e.delta);
            transform.set(zoomAtPoint(cur, cur.scale * factor, e.position.x, e.position.y));
          }}
        >
          {/* Static overscanned dot-grid translated via GPU transform (zero per-frame canvas re-rasterization) */}
          <Canvas
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: canvasSize().width + DOT_GRID_STEP * 2,
              height: canvasSize().height + DOT_GRID_STEP * 2,
              transform: dotGridTransform(),
              pointerEvents: "none",
            }}
            draw={(cx, size) => {
              const pal = skillTreePalette(colorScheme() === "dark");
              cx.clearRect(0, 0, size.width, size.height);
              cx.fillStyle = pal.dotGrid;
              for (let x = 0; x < size.width; x += DOT_GRID_STEP) {
                for (let y = 0; y < size.height; y += DOT_GRID_STEP) {
                  cx.fillRect(x, y, 1.25, 1.25);
                }
              }
            }}
          />

          {/* GPU-transformed Blueprint world layer (edges Canvas + positioned node cards) */}
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: dagLayout().width,
              height: dagLayout().height,
              transformOrigin: "top left",
              transform: `translate(${transform().tx}px, ${transform().ty}px) scale(${transform().scale})`,
            }}
          >
            {/* Smooth cubic Bézier edges */}
            <Canvas
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                width: dagLayout().width,
                height: dagLayout().height,
                pointerEvents: "none",
              }}
              draw={(cx, size) => {
                const pal = skillTreePalette(colorScheme() === "dark");
                const lay = dagLayout();
                const hov = hoveredNodeId();
                const activeEdges = chain().activeEdgeKeys;
                const teal = token("primary");

                cx.clearRect(0, 0, size.width, size.height);
                cx.lineCap = "round";

                for (const edge of lay.edges) {
                  const isActive = !hov || activeEdges.has(edge.key);
                  const dx = Math.max(28, (edge.toX - edge.fromX) * 0.48);
                  cx.beginPath();
                  cx.moveTo(edge.fromX, edge.fromY);
                  cx.bezierCurveTo(
                    edge.fromX + dx,
                    edge.fromY,
                    edge.toX - dx,
                    edge.toY,
                    edge.toX,
                    edge.toY,
                  );

                  cx.globalAlpha = isActive ? 1 : 0.14;
                  if (edge.kind === "lit") {
                    cx.strokeStyle = teal;
                    cx.lineWidth = 1.75;
                    cx.setLineDash([]);
                  } else if (edge.kind === "recommended") {
                    cx.strokeStyle = pal.recommendedEdge;
                    cx.lineWidth = 1.5;
                    cx.setLineDash([4, 4]);
                  } else {
                    cx.strokeStyle = pal.mutedEdge;
                    cx.lineWidth = 1.35;
                    cx.setLineDash([]);
                  }
                  cx.stroke();
                }
                cx.setLineDash([]);
                cx.globalAlpha = 1;
              }}
            />

            {/* Positioned 178×64px skill node cards */}
            <Each of={dagLayout().nodes} key={(item) => item.node.id}>
              {(item) => {
                const isDimmed = () => {
                  const hov = hoveredNodeId();
                  return hov !== null && !chain().activeNodeIds.has(item().node.id);
                };
                return (
                  <SkillNodeCard
                    node={item().node}
                    x={item().x}
                    y={item().y}
                    selected={props.selectedNodeId === item().node.id}
                    dimmed={isDimmed()}
                    onSelect={() => props.onSelectNode(item().node.id)}
                    onHoverChange={(h) => {
                      if (h) hoveredNodeId.set(item().node.id);
                      else if (hoveredNodeId() === item().node.id) hoveredNodeId.set(null);
                    }}
                  />
                );
              }}
            </Each>
          </View>

          {/* Top-left minimal legend capsule */}
          <View
            testID="skill-legend-capsule"
            class="bg-popover border border-border"
            style={{
              position: "absolute",
              left: SPACE[12],
              top: SPACE[12],
              height: CONTROL.sm,
              paddingLeft: SPACE[12],
              paddingRight: SPACE[12],
              borderRadius: RADIUS.full,
              flexDirection: "row",
              alignItems: "center",
              gap: SPACE[12],
              backdropFilter: "blur(12px)",
              boxShadow: cardShadow(),
              pointerEvents: "none",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              <View style={{ width: 6, height: 6, borderRadius: RADIUS.full, opacity: 0.5 }} class="bg-primary" />
              <Text style={TYPE.caption} class="text-secondary-foreground">
                {t("training.progression.levelNovice")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              <View style={{ width: 6, height: 6, borderRadius: RADIUS.full }} class="bg-primary" />
              <Text style={TYPE.caption} class="text-secondary-foreground">
                {t("training.progression.levelProficient")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 1, // token-exempt: 6px legend diamond
                  backgroundColor: skillTreePalette().tealDeep,
                  transform: "rotate(45deg)",
                }}
              />
              <Text style={TYPE.caption} class="text-secondary-foreground">
                {t("training.progression.levelMastered")}
              </Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[4] }}>
              <View style={{ width: 6, height: 6, borderRadius: RADIUS.full }} class="bg-chart-4" />
              <Text style={TYPE.caption} class="text-secondary-foreground">
                {t("training.progression.levelLearning")}
              </Text>
            </View>
          </View>

          {/* Bottom-center floating frosted zoom HUD: [ - | 100% | + | 适配 ] */}
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: SPACE[16],
              alignItems: "center",
              pointerEvents: "box-none",
            }}
          >
            <View
              testID="skill-zoom-hud"
              class="bg-popover border border-border"
              style={{
                height: CONTROL.lg,
                borderRadius: RADIUS.full,
                paddingLeft: SPACE[4],
                paddingRight: SPACE[4],
                flexDirection: "row",
                alignItems: "center",
                gap: SPACE[2],
                backdropFilter: "blur(12px)",
                boxShadow: popoverShadow(),
              }}
            >
              <IconBtn
                testID="skill-zoom-out"
                icon="minus"
                size="sm"
                style={{ borderRadius: RADIUS.full }}
                tooltip={tip(t("training.progression.zoomOut"))}
                onPress={() => stepZoom(1 / 1.18)}
              />
              <Text
                testID="skill-zoom-pct"
                style={[
                  TYPE.caption,
                  { minWidth: 42, textAlign: "center", fontVariant: ["tabular-nums"] },
                ]}
                class="text-secondary-foreground"
              >
                {`${Math.round(transform().scale * 100)}%`}
              </Text>
              <IconBtn
                testID="skill-zoom-in"
                icon="plus"
                size="sm"
                style={{ borderRadius: RADIUS.full }}
                tooltip={tip(t("training.progression.zoomIn"))}
                onPress={() => stepZoom(1.18)}
              />
              <View style={{ width: 1, height: 14 }} class="bg-border" />
              <Btn
                testID="skill-zoom-fit"
                label={t("training.progression.fitCanvas")}
                size="sm"
                variant="ghost"
                style={{ borderRadius: RADIUS.full }}
                onPress={() => fitCanvas()}
              />
            </View>
          </View>
        </View>

        {/* Right 296px Fixed Inspector (zero canvas reflow; animated overlay drawer with outside-click dismiss when narrow) */}
        <If
          when={!narrowMode()}
          else={
            <>
              <If when={selectedNode()}>
                <View
                  testID="skill-inspector-backdrop"
                  onPress={() => props.onSelectNode(null)}
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    right: 0,
                    bottom: 0,
                  }}
                />
              </If>
              <View
                testID="skill-inspector-drawer"
                class="bg-card border-l border-border"
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  width: INSPECTOR_W,
                  boxShadow: popoverShadow(),
                  opacity: selectedNode() ? 1 : 0,
                  transform: panelTransform(Boolean(selectedNode()), INSPECTOR_W),
                  pointerEvents: selectedNode() ? "auto" : "none",
                  ...panelTransition(),
                }}
              >
                {inspectorBody()}
              </View>
            </>
          }
        >
          <View
            testID="skill-inspector"
            class="bg-card border-l border-border"
            style={{
              width: INSPECTOR_W,
              flexShrink: 0,
              minHeight: 0,
              flexDirection: "column",
            }}
          >
            {inspectorBody()}
          </View>
        </If>
      </View>
    </If>
  );
}
