import { describe, expect, test } from "nsh/test";
import type { UpdatePromptOptions } from "nsh/updater";
import {
  defaultPreviewUpdates,
  isPrereleaseVersion,
  PREVIEW_CHANNEL,
  previewUpdates,
  resolveUpdateChannel,
  scheduleStartupUpdateCheck,
  setPreviewUpdates,
  shouldRunStartupCheck,
  STARTUP_CHECK_COOLDOWN_MS,
} from "./updater";

describe("updater channel & startup check logic", () => {
  test("detects prerelease versions and picks sensible default channel", () => {
    expect(isPrereleaseVersion("0.9.0-beta.3")).toBe(true);
    expect(isPrereleaseVersion("0.9.0-rc.1")).toBe(true);
    expect(isPrereleaseVersion("0.9.0")).toBe(false);
    expect(isPrereleaseVersion(null)).toBe(false);
    expect(isPrereleaseVersion(undefined)).toBe(false);

    expect(defaultPreviewUpdates("0.9.0-beta.3")).toBe(true);
    expect(defaultPreviewUpdates("0.9.0")).toBe(false);
    expect(defaultPreviewUpdates(null)).toBe(false);
  });

  test("maps preview toggle to NSH updater channel name", () => {
    expect(resolveUpdateChannel(false)).toBeUndefined();
    expect(resolveUpdateChannel(true)).toBe(PREVIEW_CHANNEL);
  });

  test("enforces startup check cooldown and handles clock skew", () => {
    const t0 = 1_700_000_000_000;
    expect(shouldRunStartupCheck(null, t0)).toBe(true);
    expect(shouldRunStartupCheck(t0, t0 + 1_000)).toBe(false);
    expect(shouldRunStartupCheck(t0, t0 + STARTUP_CHECK_COOLDOWN_MS - 1)).toBe(false);
    expect(shouldRunStartupCheck(t0, t0 + STARTUP_CHECK_COOLDOWN_MS)).toBe(true);
    // Clock moved backward should not permanently block checks.
    expect(shouldRunStartupCheck(t0, t0 - 60_000)).toBe(true);
  });

  test("scheduleStartupUpdateCheck is a no-op in dev builds", async () => {
    const calls: UpdatePromptOptions[] = [];
    const cancel = scheduleStartupUpdateCheck(() => "zh-CN", {
      devShell: true,
      delayMs: 5,
      prompt: async (opts) => {
        if (opts) calls.push(opts);
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    cancel();
    expect(calls.length).toBe(0);
  });

  test("scheduleStartupUpdateCheck runs quietly with current channel and respects cooldown", async () => {
    const calls: UpdatePromptOptions[] = [];
    let now = 1_800_000_000_000;

    setPreviewUpdates(false);
    // Reset cooldown by opting into preview then back to stable, or advancing clock well past any prior run.
    setPreviewUpdates(true);
    setPreviewUpdates(false);

    const c1 = scheduleStartupUpdateCheck(() => "zh-CN", {
      devShell: false,
      delayMs: 5,
      cooldownMs: 60_000,
      now: () => now,
      prompt: async (opts) => {
        if (opts) calls.push(opts);
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    c1();
    expect(calls).toEqual([{ quiet: true, locale: "zh-CN", channel: undefined }]);

    // Within cooldown: second startup check is suppressed.
    now += 10_000;
    const c2 = scheduleStartupUpdateCheck(() => "zh-CN", {
      devShell: false,
      delayMs: 5,
      cooldownMs: 60_000,
      now: () => now,
      prompt: async (opts) => {
        if (opts) calls.push(opts);
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    c2();
    expect(calls.length).toBe(1);

    // Opting into preview clears cooldown and passes channel: "preview".
    setPreviewUpdates(true);
    expect(previewUpdates()).toBe(true);
    const c3 = scheduleStartupUpdateCheck(() => "en", {
      devShell: false,
      delayMs: 5,
      cooldownMs: 60_000,
      now: () => now,
      prompt: async (opts) => {
        if (opts) calls.push(opts);
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    c3();
    expect(calls.length).toBe(2);
    expect(calls[1]).toEqual({ quiet: true, locale: "en", channel: "preview" });

    // Cleanup before delay prevents firing.
    now += 120_000;
    const c4 = scheduleStartupUpdateCheck(() => "en", {
      devShell: false,
      delayMs: 30,
      cooldownMs: 60_000,
      now: () => now,
      prompt: async (opts) => {
        if (opts) calls.push(opts);
      },
    });
    c4();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.length).toBe(2);
  });
});
