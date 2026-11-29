// Pure TypeScript types & layout/filter/formatting helpers for Phase 8B Training Progression
// (Skill Tree Blueprint DAG + Milestone Achievements).
// Free of `nsh` runtime imports so unit tests can exercise all logic headlessly.

import type { LocalizedText } from "../i18n";
import { DEFAULT_SUBMISSIONS_FILTER, type SubmissionsFilter } from "./types";

export type MasteryLevel = "untouched" | "learning" | "novice" | "proficient" | "mastered";
export type SkillManualStatus = "auto" | "learning" | "mastered";
export type AchievementKind = "tiered" | "highlight" | "hidden";
export type ProgressionSubTab = "skills" | "achievements";
export type AchievementFilter = "all" | "unlocked" | "in_progress" | "easter_egg";

export interface ProgressionPresetOption {
  id: string;
  name: LocalizedText;
}

export interface SkillTreeSummary {
  total_nodes: number;
  lit_nodes: number;
  mastered_nodes: number;
  proven_mastered_nodes: number;
  proficient_nodes: number;
  novice_nodes: number;
  learning_nodes: number;
  untouched_nodes: number;
  verified_snippets_total: number;
}

export interface SkillDomainState {
  id: string;
  name: LocalizedText;
  order: number;
  total_nodes: number;
  lit_nodes: number;
  mastered_nodes: number;
  verified_snippets: number;
  has_recommended_next: boolean;
  unique_solves: number;
}

export interface MatchedProblemRef {
  platform: string;
  problem_key: string;
  title?: string | null;
  url?: string | null;
  rating?: number | null;
  solved_at: number;
  solved_date: string;
  library_problem_id?: string | null;
  has_editorial: boolean;
}

export interface MatchedSnippetRef {
  slug: string;
  title: string;
  verified_at: number;
}

export interface NextLevelGap {
  target_level: MasteryLevel;
  solves_needed: number;
  rating_needed?: number | null;
}

export interface SkillNodeState {
  id: string;
  domain: string;
  name: LocalizedText;
  col: number;
  prereqs: string[];
  tags: string[];
  level: MasteryLevel;
  proven_level: MasteryLevel;
  manual_status: SkillManualStatus;
  self_assessed: boolean;
  recommended_next: boolean;
  solves: number;
  effective_solves: number;
  max_rating?: number | null;
  verified_snippets: MatchedSnippetRef[];
  recent_problems: MatchedProblemRef[];
  next_level_gap?: NextLevelGap | null;
}

export interface AchievementTierUnlock {
  tier: number;
  threshold: number;
  unlocked_at: number;
  unlocked_date: string;
  trigger_label?: string | null;
}

export interface AchievementState {
  id: string;
  title: LocalizedText;
  description: LocalizedText;
  icon: string;
  kind: AchievementKind;
  hidden_hint: LocalizedText;
  unit: LocalizedText;
  tiers: number[];
  display_tier: number;
  current_tier: number;
  max_tier: number;
  unlocked: boolean;
  is_new: boolean;
  current_value: number;
  next_threshold?: number | null;
  unlocked_at?: number | null;
  unlocked_date?: string | null;
  trigger_label?: string | null;
  tier_unlocks: AchievementTierUnlock[];
}

export interface NewlyUnlockedAchievement {
  id: string;
  title: LocalizedText;
  tier: number;
  display_tier: number;
  kind: AchievementKind;
  trigger_label?: string | null;
}

export interface AchievementSummary {
  total_count: number;
  unlocked_count: number;
  earned_tiers: number;
  total_tiers: number;
  unread_count: number;
  latest_unlocked_id?: string | null;
}

export interface TrainingProgression {
  active_preset_id: string;
  active_preset_name: LocalizedText;
  available_presets: ProgressionPresetOption[];
  fallback_notice?: LocalizedText | null;
  tree_summary: SkillTreeSummary;
  domains: SkillDomainState[];
  nodes: SkillNodeState[];
  recommended_next_ids: string[];
  achievement_summary: AchievementSummary;
  achievements: AchievementState[];
  newly_unlocked: NewlyUnlockedAchievement[];
}

// ── Blueprint DAG Layout Constants (Spec §6.2–6.3) ──────────────────────────

export const DAG_NODE_W = 178;
export const DAG_NODE_H = 64;
export const DAG_COL_GAP = 72;
export const DAG_ROW_GAP = 22;
export const DAG_PAD_X = 48;
export const DAG_PAD_Y = 48;

export interface DagNodeLayout {
  node: SkillNodeState;
  col: number;
  row: number;
  x: number;
  y: number;
}

export type DagEdgeKind = "lit" | "recommended" | "unlit";

export interface DagEdgeLayout {
  key: string;
  fromId: string;
  toId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  kind: DagEdgeKind;
}

export interface DomainDagLayout {
  nodes: DagNodeLayout[];
  edges: DagEdgeLayout[];
  width: number;
  height: number;
  columnCount: number;
}

export function isLitLevel(level: MasteryLevel): boolean {
  return level === "novice" || level === "proficient" || level === "mastered";
}

export function edgeKey(fromId: string, toId: string): string {
  return `${fromId}->${toId}`;
}

/**
 * Computes a deterministic left-to-right layered DAG layout (`col = 0..3+`) for a single domain.
 * Nodes in each column are vertically centered relative to the tallest column so edges stay smooth
 * and balanced inside the blueprint canvas.
 */
export function layoutDomainDag(domainNodes: readonly SkillNodeState[]): DomainDagLayout {
  if (domainNodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      width: DAG_PAD_X * 2 + DAG_NODE_W,
      height: DAG_PAD_Y * 2 + DAG_NODE_H,
      columnCount: 0,
    };
  }

  // Group nodes by column index, preserving definition order inside each column.
  const colMap = new Map<number, SkillNodeState[]>();
  let maxCol = 0;
  for (const n of domainNodes) {
    const col = Math.max(0, Math.floor(n.col));
    if (col > maxCol) maxCol = col;
    const list = colMap.get(col) ?? [];
    list.push(n);
    colMap.set(col, list);
  }

  // Remap populated columns to dense 0..k-1 indices while preserving relative order.
  const sortedCols = [...colMap.keys()].sort((a, b) => a - b);
  let maxRows = 1;
  for (const c of sortedCols) {
    const count = colMap.get(c)?.length ?? 0;
    if (count > maxRows) maxRows = count;
  }

  const contentH = maxRows * DAG_NODE_H + Math.max(0, maxRows - 1) * DAG_ROW_GAP;
  const contentW =
    sortedCols.length * DAG_NODE_W + Math.max(0, sortedCols.length - 1) * DAG_COL_GAP;

  const nodes: DagNodeLayout[] = [];
  const byId = new Map<string, DagNodeLayout>();

  for (let colIdx = 0; colIdx < sortedCols.length; colIdx += 1) {
    const rawCol = sortedCols[colIdx];
    const colNodes = colMap.get(rawCol) ?? [];
    const colH = colNodes.length * DAG_NODE_H + Math.max(0, colNodes.length - 1) * DAG_ROW_GAP;
    const startY = DAG_PAD_Y + Math.round((contentH - colH) / 2);
    const x = DAG_PAD_X + colIdx * (DAG_NODE_W + DAG_COL_GAP);

    for (let row = 0; row < colNodes.length; row += 1) {
      const node = colNodes[row];
      const y = startY + row * (DAG_NODE_H + DAG_ROW_GAP);
      const item: DagNodeLayout = { node, col: colIdx, row, x, y };
      nodes.push(item);
      byId.set(node.id, item);
    }
  }

  const edges: DagEdgeLayout[] = [];
  for (const toLayout of nodes) {
    for (const prereqId of toLayout.node.prereqs) {
      const fromLayout = byId.get(prereqId);
      if (!fromLayout) continue;
      const fromLit = isLitLevel(fromLayout.node.level);
      const toLit = isLitLevel(toLayout.node.level);
      let kind: DagEdgeKind = "unlit";
      if (fromLit && toLit) {
        kind = "lit";
      } else if (fromLit && toLayout.node.recommended_next) {
        kind = "recommended";
      }
      edges.push({
        key: edgeKey(fromLayout.node.id, toLayout.node.id),
        fromId: fromLayout.node.id,
        toId: toLayout.node.id,
        fromX: fromLayout.x + DAG_NODE_W,
        fromY: fromLayout.y + DAG_NODE_H / 2,
        toX: toLayout.x,
        toY: toLayout.y + DAG_NODE_H / 2,
        kind,
      });
    }
  }

  return {
    nodes,
    edges,
    width: contentW + DAG_PAD_X * 2,
    height: contentH + DAG_PAD_Y * 2,
    columnCount: sortedCols.length,
  };
}

export interface ChainHighlight {
  activeNodeIds: Set<string>;
  activeEdgeKeys: Set<string>;
}

/**
 * Computes bidirectional DAG lineage (full upstream prerequisite chain + full downstream unlock chain)
 * for `hoveredId` within `domainNodes`.
 */
export function computeChainHighlight(
  domainNodes: readonly SkillNodeState[],
  hoveredId: string | null,
): ChainHighlight {
  const activeNodeIds = new Set<string>();
  const activeEdgeKeys = new Set<string>();
  if (!hoveredId) return { activeNodeIds, activeEdgeKeys };

  const byId = new Map<string, SkillNodeState>();
  const childrenMap = new Map<string, string[]>();
  for (const n of domainNodes) {
    byId.set(n.id, n);
  }
  if (!byId.has(hoveredId)) return { activeNodeIds, activeEdgeKeys };

  for (const n of domainNodes) {
    for (const p of n.prereqs) {
      if (!byId.has(p)) continue;
      const list = childrenMap.get(p) ?? [];
      list.push(n.id);
      childrenMap.set(p, list);
    }
  }

  activeNodeIds.add(hoveredId);

  // Upstream BFS (prerequisites)
  const upQueue: string[] = [hoveredId];
  const upVisited = new Set<string>([hoveredId]);
  while (upQueue.length > 0) {
    const cur = upQueue.shift()!;
    const node = byId.get(cur);
    if (!node) continue;
    for (const prereq of node.prereqs) {
      if (!byId.has(prereq)) continue;
      activeEdgeKeys.add(edgeKey(prereq, cur));
      activeNodeIds.add(prereq);
      if (!upVisited.has(prereq)) {
        upVisited.add(prereq);
        upQueue.push(prereq);
      }
    }
  }

  // Downstream BFS (unlocked nodes)
  const downQueue: string[] = [hoveredId];
  const downVisited = new Set<string>([hoveredId]);
  while (downQueue.length > 0) {
    const cur = downQueue.shift()!;
    const children = childrenMap.get(cur) ?? [];
    for (const child of children) {
      activeEdgeKeys.add(edgeKey(cur, child));
      activeNodeIds.add(child);
      if (!downVisited.has(child)) {
        downVisited.add(child);
        downQueue.push(child);
      }
    }
  }

  return { activeNodeIds, activeEdgeKeys };
}

export const DAG_MIN_SCALE = 0.35;
export const DAG_MAX_SCALE = 1.6;

export interface DagTransform {
  scale: number;
  tx: number;
  ty: number;
}

export function clampDagScale(scale: number): number {
  return Math.min(DAG_MAX_SCALE, Math.max(DAG_MIN_SCALE, Math.round(scale * 1000) / 1000));
}

/** Computes a centered fit-to-viewport transform for a domain DAG canvas. */
export function computeFitTransform(
  contentW: number,
  contentH: number,
  viewportW: number,
  viewportH: number,
): DagTransform {
  if (contentW <= 0 || contentH <= 0 || viewportW <= 0 || viewportH <= 0) {
    return { scale: 1, tx: 0, ty: 0 };
  }
  const usableW = Math.max(120, viewportW - 32);
  const usableH = Math.max(120, viewportH - 80); // leave breathing room for top legend & bottom HUD
  const rawScale = Math.min(usableW / contentW, usableH / contentH, 1.05);
  const scale = clampDagScale(rawScale);
  const tx = Math.round((viewportW - contentW * scale) / 2);
  const ty = Math.round((viewportH - contentH * scale) / 2) - 8;
  return { scale, tx, ty };
}

/** Computes a new transform after zooming toward a focal point `(pivotX, pivotY)` in viewport coordinates. */
export function zoomAtPoint(
  cur: DagTransform,
  nextScaleRaw: number,
  pivotX: number,
  pivotY: number,
): DagTransform {
  const nextScale = clampDagScale(nextScaleRaw);
  if (Math.abs(nextScale - cur.scale) < 1e-4) return cur;
  const ratio = nextScale / cur.scale;
  const tx = pivotX - (pivotX - cur.tx) * ratio;
  const ty = pivotY - (pivotY - cur.ty) * ratio;
  return { scale: nextScale, tx, ty };
}

// ── Achievement Filtering & Toast Formatting ────────────────────────────────

export function filterAchievements(
  items: readonly AchievementState[],
  filter: AchievementFilter,
): AchievementState[] {
  switch (filter) {
    case "all":
      return [...items];
    case "unlocked":
      return items.filter((a) => a.unlocked);
    case "in_progress":
      return items.filter((a) => !a.unlocked && a.kind !== "hidden");
    case "easter_egg":
      return items.filter((a) => a.kind === "highlight" || a.kind === "hidden");
  }
}

export function formatNewlyUnlockedToastText(
  newlyUnlocked: readonly NewlyUnlockedAchievement[],
  resolveText: (text: LocalizedText) => string,
  formatters: {
    single: (title: string) => string;
    multiple: (count: number) => string;
  },
): string | null {
  if (newlyUnlocked.length === 0) return null;
  if (newlyUnlocked.length === 1) {
    const title = resolveText(newlyUnlocked[0].title) || newlyUnlocked[0].id;
    return formatters.single(title);
  }
  return formatters.multiple(newlyUnlocked.length);
}

export function romanTier(tier: number): string {
  switch (tier) {
    case 1:
      return "I";
    case 2:
      return "II";
    case 3:
      return "III";
    case 4:
      return "IV";
    default:
      return "";
  }
}

// ── Optimistic Manual Skill Status Update ───────────────────────────────────

/**
 * Applies a manual status change optimistically so the UI responds in 1 frame before the
 * Rust Core returns the recomputed `TrainingProgression`.
 */
export function applyOptimisticSkillStatus(
  prog: TrainingProgression,
  nodeId: string,
  status: SkillManualStatus,
): TrainingProgression {
  const nextNodes = prog.nodes.map((n) => {
    if (n.id !== nodeId) return n;
    let level: MasteryLevel = n.proven_level;
    let selfAssessed = false;
    if (status === "learning") {
      level = "learning";
    } else if (status === "mastered") {
      level = "mastered";
      selfAssessed = n.proven_level !== "mastered";
    }
    return {
      ...n,
      manual_status: status,
      level,
      self_assessed: selfAssessed,
      recommended_next: level === "untouched" ? n.recommended_next : false,
    };
  });

  // Recompute summary counts deterministically.
  let lit = 0;
  let mastered = 0;
  let provenMastered = 0;
  let proficient = 0;
  let novice = 0;
  let learning = 0;
  let untouched = 0;
  for (const n of nextNodes) {
    if (isLitLevel(n.level)) lit += 1;
    if (n.level === "mastered") mastered += 1;
    if (n.proven_level === "mastered") provenMastered += 1;
    if (n.level === "proficient") proficient += 1;
    if (n.level === "novice") novice += 1;
    if (n.level === "learning") learning += 1;
    if (n.level === "untouched") untouched += 1;
  }

  const nextDomains = prog.domains.map((d) => {
    const dn = nextNodes.filter((n) => n.domain === d.id);
    return {
      ...d,
      lit_nodes: dn.filter((n) => isLitLevel(n.level)).length,
      mastered_nodes: dn.filter((n) => n.level === "mastered").length,
      has_recommended_next: dn.some((n) => n.recommended_next),
    };
  });

  return {
    ...prog,
    nodes: nextNodes,
    domains: nextDomains,
    tree_summary: {
      ...prog.tree_summary,
      lit_nodes: lit,
      mastered_nodes: mastered,
      proven_mastered_nodes: provenMastered,
      proficient_nodes: proficient,
      novice_nodes: novice,
      learning_nodes: learning,
      untouched_nodes: untouched,
    },
  };
}

/** Builds a SubmissionsFilter when drilling down from a skill node inspector to Submissions tab. */
export function drilldownFromSkillNode(node: SkillNodeState): SubmissionsFilter {
  const primaryTag = node.tags[0] ?? node.id;
  return {
    ...DEFAULT_SUBMISSIONS_FILTER,
    byProblem: true,
    verdict: "AC",
    tag: primaryTag,
  };
}
