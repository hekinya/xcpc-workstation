// Native bridge wrapper & active-action achievement toast helper for Phase 8B Progression.
// Safely guards optional native methods until the Rust bridge is present and supports both
// `{ ok, json, error }` and `JsonReportResultJs` (`{ ok, reportJson, error }`) payload shapes.

import { resolveLocalized, t } from "../i18n";
import { preview } from "../store";
import { showToast } from "../Toast";
import {
  formatNewlyUnlockedToastText,
  type NewlyUnlockedAchievement,
  type SkillManualStatus,
  type TrainingProgression,
} from "./progressionLogic";

interface ProgressionBridgeRes {
  ok: boolean;
  json?: string | null;
  reportJson?: string | null;
  error?: string | null;
  code?: string | null;
}

interface ProgressionBridgeHost {
  trainingProgressionAsync?: (preset?: string | null) => Promise<ProgressionBridgeRes>;
  trainingSkillSet?: (
    nodeId: string,
    status: SkillManualStatus,
  ) => Promise<ProgressionBridgeRes> | ProgressionBridgeRes;
  trainingAchievementsMarkSeen?: () => Promise<{ ok: boolean; error?: string | null }> | { ok: boolean; error?: string | null };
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

export async function fetchTrainingProgression(
  preset?: string | null,
): Promise<TrainingProgression | undefined> {
  try {
    const fn = bridgeHost().trainingProgressionAsync;
    if (typeof fn !== "function") return undefined;
    const res = await fn.call(preview, preset ?? null);
    return parseProgressionRes(res);
  } catch {
    return undefined;
  }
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
      const code = (res?.code ?? "").toLowerCase();
      const rawErr = (res?.error ?? "").toLowerCase();
      if (code === "read_only" || rawErr.includes("read-only") || rawErr.includes("read_only")) {
        return { ok: false, error: t("training.progression.readOnlyBlocked") };
      }
      return { ok: false, error: t("training.progression.statusUpdateFailed") };
    }
    return { ok: true, data: parseProgressionRes(res) };
  } catch {
    return { ok: false, error: t("training.progression.statusUpdateFailed") };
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
