// Native bridge wrapper & active-action achievement toast helper for Phase 8B/8C Progression & Problem Sheets.
// Safely guards optional native methods until the Rust bridge is present and supports both
// `{ ok, json, error }` and `JsonReportResultJs` (`{ ok, reportJson, error }`) payload shapes.

import { resolveLocalized, t } from "../i18n";
import { preview } from "../store";
import { showToast } from "../Toast";
import {
  formatNewlyUnlockedToastText,
  type ConfigFileIssue,
  type NewlyUnlockedAchievement,
  type SkillManualStatus,
  type ToggleSheetItemAcRequest,
  type TrainingProgression,
} from "./progressionLogic";

interface ProgressionBridgeRes {
  ok: boolean;
  json?: string | null;
  reportJson?: string | null;
  error?: string | null;
  code?: string | null;
}

export interface CreateSheetPayload {
  id: string;
  name: string;
  description?: string | null;
}

export interface UpsertSheetSectionPayload {
  id: string;
  name: string;
  description?: string | null;
  skill_nodes: string[];
}

export interface AddSheetItemPayload {
  platform?: string | null;
  problem_key?: string | null;
  problem_id?: string | null;
  title?: string | null;
  url?: string | null;
  required: boolean;
  note?: string | null;
}

interface ProgressionBridgeHost {
  trainingProgressionAsync?: (preset?: string | null) => Promise<ProgressionBridgeRes>;
  trainingSkillSet?: (
    nodeId: string,
    status: SkillManualStatus,
  ) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingDomainSkillSet?: (
    domainId: string,
    status: SkillManualStatus,
  ) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingAchievementsMarkSeen?: () => Promise<{ ok: boolean; error?: string | null }> | { ok: boolean; error?: string | null };
  trainingSheetToggleAc?: (reqJson: string) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingSheetCreate?: (reqJson: string) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingSheetUpsertSection?: (
    sheetId: string,
    sectionJson: string,
  ) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingSheetAddItem?: (
    sheetId: string,
    sectionId: string,
    itemJson: string,
  ) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
}

function bridgeHost(): ProgressionBridgeHost {
  return preview as unknown as ProgressionBridgeHost;
}

function parseProgressionRes(res: ProgressionBridgeRes | undefined): TrainingProgression | undefined {
  if (!res?.ok) return undefined;
  const raw = res.json ?? res.reportJson;
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as TrainingProgression;
  } catch {
    return undefined;
  }
}

function mapWriteError(res: ProgressionBridgeRes | undefined, fallbackKey: "training.progression.statusUpdateFailed" | "training.sheets.actionFailed"): string {
  const code = (res?.code ?? "").toLowerCase();
  const rawErr = (res?.error ?? "").toLowerCase();
  if (code === "read_only" || rawErr.includes("read-only") || rawErr.includes("read_only")) {
    return t("training.progression.readOnlyBlocked");
  }
  return t(fallbackKey);
}

/** A progression load failure; `issue` names the broken config file when Core knows it. */
export class ProgressionLoadError extends Error {
  readonly issue?: ConfigFileIssue;

  constructor(message: string, issue?: ConfigFileIssue) {
    super(message);
    this.name = "ProgressionLoadError";
    this.issue = issue;
  }
}

function parseConfigIssue(res: ProgressionBridgeRes): ConfigFileIssue | undefined {
  if (res.code !== "invalid_config") return undefined;
  const raw = res.reportJson ?? res.json;
  if (!raw) return undefined;
  try {
    const issue = JSON.parse(raw) as ConfigFileIssue;
    return typeof issue?.file === "string" ? issue : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Loads the full progression payload. Resolves `undefined` only when the native bridge is absent
 * (headless tests); a Core failure rejects with {@link ProgressionLoadError} so the view can show
 * an error state instead of spinning forever.
 */
export async function fetchTrainingProgression(
  preset?: string | null,
): Promise<TrainingProgression | undefined> {
  const fn = bridgeHost().trainingProgressionAsync;
  if (typeof fn !== "function") return undefined;
  let res: ProgressionBridgeRes | undefined;
  try {
    res = await fn.call(preview, preset ?? null);
  } catch (err) {
    throw new ProgressionLoadError(err instanceof Error ? err.message : String(err));
  }
  if (!res?.ok) {
    throw new ProgressionLoadError(res?.error ?? "", res ? parseConfigIssue(res) : undefined);
  }
  const data = parseProgressionRes(res);
  if (!data) throw new ProgressionLoadError("invalid progression payload");
  return data;
}

export async function setTrainingSkillStatus(
  nodeId: string,
  status: SkillManualStatus,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingSkillSet;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.progression.statusUpdateFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, nodeId, status));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.progression.statusUpdateFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.progression.statusUpdateFailed") };
  }
}

export async function setTrainingDomainSkillStatus(
  domainId: string,
  status: SkillManualStatus,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingDomainSkillSet;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.progression.statusUpdateFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, domainId, status));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.progression.statusUpdateFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.progression.statusUpdateFailed") };
  }
}

export async function toggleProblemSheetItemAc(
  req: ToggleSheetItemAcRequest,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingSheetToggleAc;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.sheets.actionFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, JSON.stringify(req)));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.sheets.actionFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.sheets.actionFailed") };
  }
}

export async function createWorkspaceProblemSheet(
  req: CreateSheetPayload,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingSheetCreate;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.sheets.actionFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, JSON.stringify(req)));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.sheets.actionFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.sheets.actionFailed") };
  }
}

export async function upsertWorkspaceProblemSheetSection(
  sheetId: string,
  section: UpsertSheetSectionPayload,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingSheetUpsertSection;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.sheets.actionFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, sheetId, JSON.stringify(section)));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.sheets.actionFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.sheets.actionFailed") };
  }
}

export async function addWorkspaceProblemSheetItem(
  sheetId: string,
  sectionId: string,
  item: AddSheetItemPayload,
): Promise<{ ok: boolean; data?: TrainingProgression; error?: string }> {
  try {
    const fn = bridgeHost().trainingSheetAddItem;
    if (typeof fn !== "function") {
      return { ok: false, error: t("training.sheets.actionFailed") };
    }
    const res = await Promise.resolve(fn.call(preview, sheetId, sectionId, JSON.stringify(item)));
    if (!res?.ok) {
      return { ok: false, error: mapWriteError(res, "training.sheets.actionFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.sheets.actionFailed") };
  }
}

export async function markTrainingAchievementsSeen(): Promise<boolean> {
  try {
    const fn = bridgeHost().trainingAchievementsMarkSeen;
    if (typeof fn !== "function") return false;
    const res = await Promise.resolve(fn.call(preview));
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

/**
 * Displays a single-slot bottom-right Toast for newly unlocked achievements (Spec §4.4).
 * Returns `true` if a toast was shown.
 */
export function showNewlyUnlockedAchievementsToast(
  newlyUnlocked: readonly NewlyUnlockedAchievement[],
  onView: () => void,
): boolean {
  const text = formatNewlyUnlockedToastText(newlyUnlocked, (lt) => resolveLocalized(lt), {
    single: (title) => t("training.progression.toastSingle", { title }),
    multiple: (count) => t("training.progression.toastMultiple", { count }),
  });
  if (!text) return false;
  showToast({
    tone: "success",
    text,
    durationMs: 4500,
    action: {
      label: t("training.progression.toastView"),
      run: onView,
    },
  });
  return true;
}
