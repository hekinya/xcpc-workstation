import { signal, Storage } from "nsh";
import { promptForUpdate, shellInfo } from "nsh/updater";

export const PREVIEW_CHANNEL = "preview";
export const UPDATE_PREFS_STORAGE_KEY = "xcpc.updater.v1";

/** Wait briefly after first mount so startup update checks never contend with initial render. */
export const STARTUP_CHECK_DELAY_MS = 3_000;

/** Minimum interval between automatic startup update checks so repeated launches never nag. */
export const STARTUP_CHECK_COOLDOWN_MS = 12 * 60 * 60 * 1000;

interface UpdaterPrefs {
  previewUpdates?: boolean;
  lastStartupCheckAt?: number | null;
}

/** Returns the packaged app version, or null in development / headless runs. */
export function readShellVersion(): string | null {
  try {
    return shellInfo().version ?? null;
  } catch {
    return null;
  }
}

/** True when running from source (`nsh dev`) or in headless tests without a packaged shell. */
export function isDevShell(): boolean {
  return readShellVersion() == null;
}

/** Semver prerelease versions carry a hyphen suffix (e.g. `0.9.0-beta.3`). */
export function isPrereleaseVersion(version: string | null | undefined): boolean {
  return typeof version === "string" && version.includes("-");
}

/** Users who installed a prerelease build track preview updates by default; stable builds do not. */
export function defaultPreviewUpdates(version: string | null | undefined): boolean {
  return isPrereleaseVersion(version);
}

/** Maps the preview toggle to the NSH updater channel name (`undefined` selects the default stable source). */
export function resolveUpdateChannel(preview: boolean): string | undefined {
  return preview ? PREVIEW_CHANNEL : undefined;
}

/** True when enough time has elapsed since the previous background startup check. */
export function shouldRunStartupCheck(
  lastCheckAt: number | null,
  now: number,
  cooldownMs: number = STARTUP_CHECK_COOLDOWN_MS,
): boolean {
  if (lastCheckAt == null || !Number.isFinite(lastCheckAt)) return true;
  if (now < lastCheckAt) return true;
  return now - lastCheckAt >= cooldownMs;
}

export const previewUpdates = signal<boolean>(defaultPreviewUpdates(readShellVersion()));
let lastStartupCheckAt: number | null = null;
let hasExplicitPreviewPref = false;

function persistUpdaterPrefs(): void {
  const payload: UpdaterPrefs = {
    ...(hasExplicitPreviewPref ? { previewUpdates: previewUpdates() } : {}),
    lastStartupCheckAt,
  };
  try {
    void Storage.setItem(UPDATE_PREFS_STORAGE_KEY, JSON.stringify(payload)).catch(() => {});
  } catch {
    // Headless test environments may not expose Storage.
  }
}

/** Restores persisted updater preferences from NSH Storage. */
export async function hydrateUpdaterPrefs(): Promise<void> {
  try {
    const raw = await Storage.getItem(UPDATE_PREFS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as UpdaterPrefs;
    if (!parsed || typeof parsed !== "object") return;
    if (typeof parsed.previewUpdates === "boolean") {
      hasExplicitPreviewPref = true;
      previewUpdates.set(parsed.previewUpdates);
    }
    if (typeof parsed.lastStartupCheckAt === "number" && Number.isFinite(parsed.lastStartupCheckAt)) {
      lastStartupCheckAt = parsed.lastStartupCheckAt;
    }
  } catch {
    // Ignore corrupt payloads or headless environments without Storage.
  }
}

/** Updates and persists whether the app tracks the preview update channel. */
export function setPreviewUpdates(enabled: boolean): void {
  hasExplicitPreviewPref = true;
  previewUpdates.set(enabled);
  // Clear startup cooldown when opting into preview so a subsequent launch checks promptly.
  if (enabled) {
    lastStartupCheckAt = null;
  }
  persistUpdaterPrefs();
}

/** Runs an interactive update check initiated by the user from Settings -> About. */
export async function checkForUpdatesInteractive(locale: string): Promise<void> {
  await promptForUpdate({
    quiet: false,
    locale,
    channel: resolveUpdateChannel(previewUpdates()),
  });
}

/**
 * Schedules a restrained, quiet startup update check after initial mount.
 * Respects dev builds (no-op) and a 12-hour cooldown between background checks.
 */
export function scheduleStartupUpdateCheck(
  getLocale: () => string,
  opts?: {
    delayMs?: number;
    cooldownMs?: number;
    now?: () => number;
    devShell?: boolean;
    prompt?: typeof promptForUpdate;
  },
): () => void {
  const dev = opts?.devShell ?? isDevShell();
  if (dev) return () => {};

  const delayMs = opts?.delayMs ?? STARTUP_CHECK_DELAY_MS;
  const cooldownMs = opts?.cooldownMs ?? STARTUP_CHECK_COOLDOWN_MS;
  const nowFn = opts?.now ?? Date.now;
  const promptFn = opts?.prompt ?? promptForUpdate;

  const timer = setTimeout(() => {
    const now = nowFn();
    if (!shouldRunStartupCheck(lastStartupCheckAt, now, cooldownMs)) return;
    lastStartupCheckAt = now;
    persistUpdaterPrefs();
    void promptFn({
      quiet: true,
      locale: getLocale(),
      channel: resolveUpdateChannel(previewUpdates()),
    }).catch(() => {});
  }, delayMs);

  return () => clearTimeout(timer);
}
