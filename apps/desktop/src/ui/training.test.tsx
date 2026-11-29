import { describe, expect, open, test } from "nsh/test";
import { resolveLocalized } from "./i18n";
import { spaceName, windowTitle } from "./logic";
import { goSpace, info, space } from "./store";
import {
  applyOptimisticSkillStatus,
  computeChainHighlight,
  computeFitTransform,
  drilldownFromSkillNode,
  filterAchievements,
  formatNewlyUnlockedToastText,
  layoutDomainDag,
  zoomAtPoint,
  type AchievementState,
  type SkillNodeState,
  type TrainingProgression,
} from "./training/progressionLogic";
import {
  buildRollingHeatmapGrid,
  DEFAULT_SUBMISSIONS_FILTER,
  drilldownFromBucket,
  drilldownFromTag,
  formatCountdown,
  formatDuration,
  formatTagLabel,
  groupContestsByTime,
  hasActiveSubmissionsFilter,
  heatmapCellColor,
  niceRatingTicks,
  niceXTickIndices,
  platformDisplayName,
  verdictDisplayLabel,
  verdictTone,
  type ContestCalendarItem,
  type DifficultyBucket,
} from "./training/types";

describe("Training space helpers & drill-down state", () => {
  test("drilldownFromBucket fills byProblem, AC verdict, and rating bounds", () => {
    const bucket: DifficultyBucket = {
      label: "1900–2099",
      min_rating: 1900,
      max_rating: 2100,
      ac_count: 12,
    };
    const f = drilldownFromBucket(bucket);
    expect(f.byProblem).toBe(true);
    expect(f.verdict).toBe("AC");
    expect(f.minRating).toBe(1900);
    expect(f.maxRating).toBe(2100);
    expect(f.tag).toBe("");
    expect(hasActiveSubmissionsFilter(f)).toBe(true);
    expect(hasActiveSubmissionsFilter(DEFAULT_SUBMISSIONS_FILTER)).toBe(false);
  });

  test("drilldownFromTag fills tag, minRating, byProblem, and AC verdict", () => {
    const f = drilldownFromTag("graphs", 1900);
    expect(f.byProblem).toBe(true);
    expect(f.verdict).toBe("AC");
    expect(f.tag).toBe("graphs");
    expect(f.minRating).toBe(1900);
    expect(f.maxRating).toBeNull();
    expect(hasActiveSubmissionsFilter(f)).toBe(true);
  });

  test("buildRollingHeatmapGrid builds a 53-week GitHub-style rolling 12-month grid and merges sparse cells", () => {
    const endDate = new Date(2026, 10, 26); // 2026-11-26 (Thu)
    const grid = buildRollingHeatmapGrid(
      [
        { date: "2025-12-15", ac_count: 2, submission_count: 4, max_rating: 1900 },
        { date: "2026-11-26", ac_count: 3, submission_count: 5, max_rating: 2100 },
        { date: "2020-01-01", ac_count: 9, submission_count: 9, max_rating: 3000 },
      ],
      endDate,
    );
    expect(grid.weeks).toBe(53);
    expect(grid.days[0].dayOfWeek).toBe(0); // Sunday-aligned start
    expect(grid.days[grid.days.length - 1].date).toBe("2026-11-26");
    expect(grid.days.length).toBeGreaterThanOrEqual(365);
    expect(grid.days.length).toBeLessThanOrEqual(371);
    expect(grid.monthStarts.length).toBeGreaterThanOrEqual(12);

    const prevYearCell = grid.days.find((d) => d.date === "2025-12-15");
    expect(prevYearCell).toBeDefined();
    expect(prevYearCell!.acCount).toBe(2);
    expect(prevYearCell!.maxRating).toBe(1900);

    const todayCell = grid.days.find((d) => d.date === "2026-11-26");
    expect(todayCell).toBeDefined();
    expect(todayCell!.acCount).toBe(3);
    expect(todayCell!.submissionCount).toBe(5);
    expect(todayCell!.maxRating).toBe(2100);

    // Cells older than 12 months are excluded from the rolling grid
    expect(grid.days.find((d) => d.date === "2020-01-01")).toBeUndefined();

    // Leap day coverage when rolling window crosses Feb 29
    const leapGrid = buildRollingHeatmapGrid(
      [{ date: "2024-02-29", ac_count: 4, submission_count: 6, max_rating: 2200 }],
      new Date(2024, 11, 31),
    );
    const leapDay = leapGrid.days.find((d) => d.date === "2024-02-29");
    expect(leapDay).toBeDefined();
    expect(leapDay!.acCount).toBe(4);
  });

  test("dual-mode heatmapCellColor distinguishes count vs rating modes and empty days", () => {
    const emptyDay = {
      date: "2025-01-01",
      weekIndex: 0,
      dayOfWeek: 3,
      month: 1,
      acCount: 0,
      submissionCount: 0,
      maxRating: null,
    };
    const highRatingLowCount = {
      ...emptyDay,
      acCount: 1,
      submissionCount: 2,
      maxRating: 2500,
    };
    const emptyColor = heatmapCellColor(emptyDay, "count", false);
    const countColor = heatmapCellColor(highRatingLowCount, "count", false);
    const ratingColor = heatmapCellColor(highRatingLowCount, "rating", false);

    expect(countColor).not.toBe(emptyColor);
    expect(ratingColor).not.toBe(emptyColor);
    expect(ratingColor).not.toBe(countColor);
  });

  test("time, duration, rating ticks, local platform/verdict, and contest grouping helpers behave cleanly", () => {
    expect(platformDisplayName("codeforces")).toBe("Codeforces");
    expect(platformDisplayName("atcoder")).toBe("AtCoder");
    expect(platformDisplayName("local", false)).toBe("本地");
    expect(platformDisplayName("local", true)).toBe("Local");

    // Chinese defaults
    expect(formatDuration(7200)).toBe("2 小时");
    expect(formatDuration(8100)).toBe("2 小时 15 分");
    expect(formatDuration(2700)).toBe("45 分");
    expect(formatDuration(7 * 86_400)).toBe("7 天");
    expect(formatCountdown(100_000, 10_000)).toBe("1 天");
    expect(formatCountdown(13_600, 10_000)).toBe("1 小时");

    // English mode
    expect(formatDuration(7200, true)).toBe("2h");
    expect(formatDuration(5400, true)).toBe("1h 30m");
    expect(formatDuration(7 * 86_400, true)).toBe("7d");
    expect(formatCountdown(100_000, 10_000, true)).toBe("1d 1h");

    // Nice rating ticks cover 3000+ cleanly
    const highTicks = niceRatingTicks(1200, 4000);
    expect(highTicks.some((v) => v >= 3000)).toBe(true);
    expect(highTicks.some((v) => v >= 3500)).toBe(true);
    expect(niceXTickIndices(10, 5)).toEqual([0, 2, 5, 7, 9]);

    // Contest grouping into Today / This Week / Later / Finished
    const now = Math.floor(new Date(2026, 10, 24, 12, 0, 0).getTime() / 1000);
    const contests: ContestCalendarItem[] = [
      { platform: "codeforces", contest_id: "1", name: "Today Round", start_time: now + 3600, duration_sec: 7200, end_time: now + 10800, status: "upcoming", updated_at: "" },
      { platform: "atcoder", contest_id: "2", name: "Week Round", start_time: now + 3 * 86_400, duration_sec: 6000, end_time: now + 3 * 86_400 + 6000, status: "upcoming", updated_at: "" },
      { platform: "codeforces", contest_id: "3", name: "Later Round", start_time: now + 12 * 86_400, duration_sec: 7200, end_time: now + 12 * 86_400 + 7200, status: "upcoming", updated_at: "" },
      { platform: "codeforces", contest_id: "4", name: "Old Round", start_time: now - 86_400, duration_sec: 7200, end_time: now - 79_200, status: "finished", updated_at: "" },
    ];
    const groups = groupContestsByTime(contests, now);
    expect(groups.map((g) => g.group)).toEqual(["today", "thisWeek", "later", "finished"]);

    expect(verdictTone("AC")).toBe("ac");
    expect(verdictTone("WA")).toBe("wa");
    expect(verdictTone("TLE")).toBe("tle");
    expect(verdictTone("ATTEMPTED")).toBe("attempted");
    expect(verdictTone("TODO")).toBe("todo");
    expect(verdictDisplayLabel("ATTEMPTED", false)).toBe("尝试中");
    expect(verdictDisplayLabel("ATTEMPTED", true)).toBe("Attempted");
    expect(verdictDisplayLabel("TODO", false)).toBe("待补");
    expect(verdictDisplayLabel("TODO", true)).toBe("Todo");

    // Chinese tag localization & English / unknown fallback
    expect(formatTagLabel("dp")).toBe("动态规划");
    expect(formatTagLabel("graphs")).toBe("图论");
    expect(formatTagLabel("constructive algorithms")).toBe("构造");
    expect(formatTagLabel("dfs and similar")).toBe("搜索");
    expect(formatTagLabel("fft")).toBe("FFT");
    expect(formatTagLabel("custom-rare-tag")).toBe("custom-rare-tag");
    expect(formatTagLabel("dp", true)).toBe("dp");
  });

  test("goSpace('training') falls back to 'problems' when workspace.trainingEnabled is false", () => {
    const prevInfo = info();
    const prevSpace = space();
    try {
      info.set({ ...prevInfo, trainingEnabled: false });
      goSpace("training");
      expect(space()).toBe("problems");

      info.set({ ...prevInfo, trainingEnabled: true });
      goSpace("training");
      expect(space()).toBe("training");
      expect(windowTitle({ workspace: true, workspaceName: "ws", space: "training" })).toBe(
        `${spaceName("training")} — ws`,
      );
    } finally {
      info.set(prevInfo);
      space.set(prevSpace);
    }
  });
});

describe("Training UI headless layout & interaction tests (960x980)", () => {
  test("Overview renders unified Overview Band, rolling 12-month heatmap without year switcher/hint, and scrolls to 标签分布", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "overview" },
    });

    expect(app.shows("id:training-overview-scroll")).toBe(true);
    expect(app.shows("id:training-overview-band")).toBe(true);
    expect(app.shows("id:training-account-codeforces")).toBe(true);
    expect(app.shows("id:training-kpi-window")).toBe(true);
    expect(app.shows("id:training-kpi-streak")).toBe(true);
    expect(app.shows("id:training-kpi-today")).toBe(true);
    expect(app.shows("id:training-heatmap-card")).toBe(true);
    expect(app.shows("id:heatmap-mode-count")).toBe(true);
    expect(app.shows("id:heatmap-mode-rating")).toBe(true);
    // Rolling 12-month heatmap has no year switcher and no static hover hint text
    expect(app.shows("id:heatmap-year-2026")).toBe(false);
    expect(app.shows("id:heatmap-year-2025")).toBe(false);
    // Time-window selector lives in TrainingView Toolbar, not inside OverviewTab body
    expect(app.shows("id:training-window-30d")).toBe(false);
    expect(app.shows("id:training-rating-chart")).toBe(true);
    expect(app.shows("id:training-kpi-month")).toBe(false);
    expect(app.shows("id:training-window-caption")).toBe(false);

    const topTexts = app.texts();
    expect(topTexts).toContain("Codeforces");
    expect(topTexts).toContain("3769");
    expect(topTexts).toContain("过题");
    expect(topTexts).toContain("连续");
    expect(topTexts).toContain("今日");
    expect(topTexts).not.toContain("悬停或点击方格查看当日明细");

    // Compact unified Overview Band + rolling heatmap fits cleanly to bottom distributions on 960x980
    expect(app.shows("id:training-tags-card")).toBe(true);
    expect(app.shows("id:training-tags-header")).toBe(true);
    expect(topTexts).toContain("标签分布");
    expect(topTexts).toContain("标签");
    expect(topTexts).toContain("均难");
    expect(topTexts).toContain("动态规划");
    expect(topTexts).toContain("图论");
    expect(topTexts).toContain("做出的题有多难");
  });

  test("TrainingView Toolbar shows time range ONLY on Overview and keeps last-synced out of permanent toolbar text", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "shell-populated" },
    });

    expect(app.shows("id:training-topbar")).toBe(true);
    expect(app.shows("id:training-window-30d")).toBe(true);
    expect(app.shows("id:training-window-90d")).toBe(true);
    expect(app.shows("id:training-window-year")).toBe(true);
    expect(app.shows("id:training-window-all")).toBe(true);
    expect(app.shows("id:training-sync-btn")).toBe(true);
    expect(app.shows("id:training-manual-log-btn")).toBe(true);
    // Last-synced timestamp lives only in the Sync IconBtn tooltip, never permanently in the toolbar
    expect(app.shows("id:training-last-synced")).toBe(false);
    expect(app.texts().some((s) => s.includes("上次同步"))).toBe(false);

    // Switching to Contests hides the time-range selector
    await app.press("id:training-tab-contests");
    expect(app.shows("id:training-window-30d")).toBe(false);
    expect(app.shows("id:training-sync-btn")).toBe(true);
    expect(app.shows("id:training-manual-log-btn")).toBe(true);

    // Switching to Submissions also keeps time-range hidden
    await app.press("id:training-tab-submissions");
    expect(app.shows("id:training-window-30d")).toBe(false);

    // Switching back to Overview restores the time-range selector
    await app.press("id:training-tab-overview");
    expect(app.shows("id:training-window-30d")).toBe(true);
    expect(app.shows("id:training-overview-band")).toBe(true);
  });

  test("Local-only user sees Overview dashboard (not onboarding) and hides empty Rating chart", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "local-overview" },
    });

    expect(app.shows("id:training-overview-empty")).toBe(false);
    expect(app.shows("id:training-kpi-window")).toBe(true);
    expect(app.shows("id:training-kpi-streak")).toBe(true);
    expect(app.shows("id:training-kpi-today")).toBe(true);
    expect(app.shows("id:training-rating-chart")).toBe(false);
    expect(app.shows("id:training-trend-chart")).toBe(true);
  });

  test("Overview renders dual-path onboarding (manual log + OJ handles) when unconfigured", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "empty" },
    });

    expect(app.shows("id:training-overview-empty")).toBe(true);
    expect(app.shows("id:training-onboarding-manual-card")).toBe(true);
    expect(app.shows("id:training-onboarding-manual-log-btn")).toBe(true);
    expect(app.shows("id:training-onboarding-oj-card")).toBe(true);
    expect(app.shows("id:training-onboarding-input-codeforces")).toBe(true);
    expect(app.shows("id:training-onboarding-input-atcoder")).toBe(true);
    expect(app.shows("id:training-onboarding-error-codeforces")).toBe(true);
    expect(app.shows("id:training-onboarding-error-atcoder")).toBe(true);
    expect(app.shows("id:training-kpi-window")).toBe(false);
    const texts = app.texts();
    expect(texts).toContain("手动记一题");
    expect(texts).toContain("绑定 Codeforces / AtCoder 账号");
  });

  test("SubmissionsTab displays local platform/verdict, hides AC in unsolved mode, and opens editorial", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "submissions" },
    });

    expect(app.shows("id:training-submissions-scroll")).toBe(true);
    expect(app.shows("id:submissions-mode-unsolved")).toBe(true);
    expect(app.shows("id:submissions-verdict-AC")).toBe(true);
    expect(app.shows("id:submissions-diff-menu")).toBe(true);
    expect(app.shows("id:submissions-platform-local")).toBe(true);
    expect(app.shows("id:submission-ingest-tree-dp-note")).toBe(true);
    // Row tags & local platform/verdict are localized in Chinese
    const initialTexts = app.texts();
    expect(initialTexts).toContain("贪心");
    expect(initialTexts).toContain("本地");
    expect(initialTexts).toContain("尝试中");
    expect(initialTexts).not.toContain("greedy");

    // Select AC first, then switch into 仅未过题: AC chip hides and verdict resets to ""
    await app.press("id:submissions-verdict-AC");
    await app.press("id:submissions-mode-unsolved");
    expect(app.shows("id:submissions-verdict-AC")).toBe(false);
    const afterUnsolved = app.texts().find((s) => s.startsWith("{")) ?? "{}";
    const parsedUnsolved = JSON.parse(afterUnsolved) as {
      byProblem: boolean;
      unsolvedOnly: boolean;
      verdict: string;
    };
    expect(parsedUnsolved.unsolvedOnly).toBe(true);
    expect(parsedUnsolved.byProblem).toBe(true);
    expect(parsedUnsolved.verdict).toBe("");

    // Open compact difficulty dropdown chip and select 1600–1999
    await app.press("id:submissions-diff-menu");
    await app.press("1600–1999");
    await new Promise((r) => setTimeout(r, 20));
    const afterDiff = app.texts().find((s) => s.startsWith("{")) ?? "{}";
    const parsedDiff = JSON.parse(afterDiff) as { minRating: number | null; maxRating: number | null };
    expect(parsedDiff.minRating).toBe(1600);
    expect(parsedDiff.maxRating).toBe(1999);

    // Click Open on an already-ingested problem and verify editorial handoff
    await app.press("id:submission-open-1900A");
    expect(app.texts()).toContain("cf-1900a:editorial");
  });

  test("TrainingView shell renders 4 tabs, hides Sync when unconfigured, and submits ManualLogModal", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "shell" },
    });

    expect(app.shows("id:training-view")).toBe(true);
    expect(app.shows("id:training-topbar")).toBe(true);
    expect(app.shows("id:training-tab-overview")).toBe(true);
    expect(app.shows("id:training-tab-contests")).toBe(true);
    expect(app.shows("id:training-tab-submissions")).toBe(true);
    expect(app.shows("id:training-tab-editorials")).toBe(true);
    // On empty onboarding overview, avoid duplicate manual-log buttons (card CTA is the single entry)
    expect(app.shows("id:training-onboarding-manual-log-btn")).toBe(true);
    expect(app.shows("id:training-manual-log-btn")).toBe(false);
    // Sync button & last-synced label are hidden when no OJ accounts are configured
    expect(app.shows("id:training-sync-btn")).toBe(false);
    expect(app.shows("id:training-last-synced")).toBe(false);

    // Open ManualLogModal from the single onboarding entry, type a title, and submit
    await app.press("id:training-onboarding-manual-log-btn");
    expect(app.shows("id:manual-log-modal")).toBe(true);
    await app.type("id:manual-log-problem-input", "My Custom DP Problem");
    await app.press("id:manual-log-save");
    await new Promise((r) => setTimeout(r, 30));

    const payloadText = app.texts().find((s) => s.includes("My Custom DP Problem")) ?? "";
    expect(payloadText.length).toBeGreaterThan(0);
    const parsed = JSON.parse(payloadText) as {
      title: string;
      status: string;
      create_in_library: boolean;
    };
    expect(parsed.title).toBe("My Custom DP Problem");
    expect(parsed.status).toBe("ac");
    expect(parsed.create_in_library).toBe(false);
  });

  test("Editorials tab renders items, filters by search/tag, and opens Studio on editorial tab", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "shell" },
    });

    await app.press("id:training-tab-editorials");
    expect(app.shows("id:training-editorials-root")).toBe(true);
    expect(app.shows("id:editorial-item-tree-dp")).toBe(true);
    expect(app.shows("id:editorial-item-graph-flow")).toBe(true);

    // Filter by tag via dropdown
    await app.press("id:editorials-tag-menu");
    await app.press("动态规划 >> nth=2");
    await new Promise((r) => setTimeout(r, 20));
    expect(app.shows("id:editorial-item-tree-dp")).toBe(true);
    expect(app.shows("id:editorial-item-graph-flow")).toBe(false);

    // Clear filters and filter by search
    await app.press("id:editorials-clear-filters");
    expect(app.shows("id:editorial-item-graph-flow")).toBe(true);
    await app.type("id:editorials-search", "最小割");
    await new Promise((r) => setTimeout(r, 20));
    expect(app.shows("id:editorial-item-graph-flow")).toBe(true);
    expect(app.shows("id:editorial-item-tree-dp")).toBe(false);

    // Click Edit button on selected editorial and verify Studio handoff on editorial tab
    await app.press("id:editorial-edit-btn");
    expect(app.texts()).toContain("graph-flow:editorial");
  });

  test("ContestsTab selecting a single platform keeps 全部平台 visible and clickable", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 960,
      height: 980,
      storage: { mode: "shell" },
    });

    await app.press("id:training-tab-contests");
    expect(app.shows("id:training-contests-scroll")).toBe(true);
    expect(app.shows("id:contests-platform-bar")).toBe(true);
    expect(app.shows("id:contests-platform-all")).toBe(true);
    expect(app.shows("id:contests-platform-codeforces")).toBe(true);

    // Filter to a single platform: platform bar and 全部平台 must remain visible and clickable
    await app.press("id:contests-platform-codeforces");
    expect(app.shows("id:contests-platform-bar")).toBe(true);
    expect(app.shows("id:contests-platform-all")).toBe(true);
    expect(app.texts()).toContain("全部平台");

    // Clicking 全部平台 returns cleanly without trapping the user
    await app.press("id:contests-platform-all");
    expect(app.shows("id:contests-platform-bar")).toBe(true);
    expect(app.shows("id:contests-platform-codeforces")).toBe(true);
  });

  test("Progression DAG layout, bidirectional chain highlight, zoom/fit, optimistic status, achievement filtering & toast formatting", () => {
    const nodes: SkillNodeState[] = [
      {
        id: "bit",
        domain: "ds",
        name: { zh: "树状数组", en: "Fenwick" },
        col: 0,
        prereqs: [],
        tags: ["bit"],
        level: "mastered",
        proven_level: "mastered",
        manual_status: "auto",
        self_assessed: false,
        recommended_next: false,
        solves: 14,
        effective_solves: 16,
        max_rating: 2200,
        verified_snippets: [],
        recent_problems: [],
        next_level_gap: null,
      },
      {
        id: "segtree",
        domain: "ds",
        name: { zh: "线段树", en: "Segtree" },
        col: 1,
        prereqs: ["bit"],
        tags: ["data structures"],
        level: "proficient",
        proven_level: "proficient",
        manual_status: "auto",
        self_assessed: false,
        recommended_next: false,
        solves: 6,
        effective_solves: 6,
        max_rating: 2000,
        verified_snippets: [],
        recent_problems: [],
        next_level_gap: null,
      },
      {
        id: "hjt",
        domain: "ds",
        name: { zh: "主席树", en: "Persistent" },
        col: 2,
        prereqs: ["segtree"],
        tags: ["hjt"],
        level: "untouched",
        proven_level: "untouched",
        manual_status: "auto",
        self_assessed: false,
        recommended_next: true,
        solves: 0,
        effective_solves: 0,
        max_rating: null,
        verified_snippets: [],
        recent_problems: [],
        next_level_gap: null,
      },
      {
        id: "st",
        domain: "ds",
        name: { zh: "ST 表", en: "Sparse Table" },
        col: 0,
        prereqs: [],
        tags: ["st"],
        level: "untouched",
        proven_level: "untouched",
        manual_status: "auto",
        self_assessed: false,
        recommended_next: false,
        solves: 0,
        effective_solves: 0,
        max_rating: null,
        verified_snippets: [],
        recent_problems: [],
        next_level_gap: null,
      },
    ];

    const layout = layoutDomainDag(nodes);
    expect(layout.nodes.length).toBe(4);
    expect(layout.columnCount).toBe(3);
    expect(layout.edges.length).toBe(2);
    expect(layout.edges.find((e) => e.fromId === "bit" && e.toId === "segtree")?.kind).toBe("lit");
    expect(layout.edges.find((e) => e.fromId === "segtree" && e.toId === "hjt")?.kind).toBe("recommended");

    // Hovering segtree highlights upstream (bit) and downstream (hjt), excluding unrelated (st)
    const chain = computeChainHighlight(nodes, "segtree");
    expect(chain.activeNodeIds.has("bit")).toBe(true);
    expect(chain.activeNodeIds.has("segtree")).toBe(true);
    expect(chain.activeNodeIds.has("hjt")).toBe(true);
    expect(chain.activeNodeIds.has("st")).toBe(false);
    expect(chain.activeEdgeKeys.has("bit->segtree")).toBe(true);
    expect(chain.activeEdgeKeys.has("segtree->hjt")).toBe(true);

    // Fit & focal-point zoom (including 18-node dense domain with cross-domain prereqs)
    const denseNodes: SkillNodeState[] = Array.from({ length: 18 }, (_, i) => ({
      ...nodes[0],
      id: `ds-${i}`,
      domain: "ds",
      col: Math.min(3, Math.floor(i / 5)),
      prereqs: i === 0 ? ["external-prereq"] : i >= 5 ? [`ds-${i - 5}`] : [],
      level: i < 5 ? "novice" : "untouched",
      recommended_next: i === 5,
    }));
    const denseLayout = layoutDomainDag(denseNodes);
    expect(denseLayout.nodes.length).toBe(18);
    expect(denseLayout.columnCount).toBe(4);
    // Cross-domain prereq ("external-prereq") must not produce a dangling edge in single-domain canvas
    expect(denseLayout.edges.every((e) => e.fromId !== "external-prereq")).toBe(true);
    const denseFit = computeFitTransform(denseLayout.width, denseLayout.height, 640, 480);
    expect(denseFit.scale).toBeGreaterThanOrEqual(0.35);
    expect(denseFit.scale).toBeLessThanOrEqual(1.6);

    const fit = computeFitTransform(layout.width, layout.height, 800, 500);
    expect(fit.scale).toBeGreaterThanOrEqual(0.35);
    expect(fit.scale).toBeLessThanOrEqual(1.6);
    const zoomed = zoomAtPoint(fit, fit.scale * 1.25, 400, 250);
    expect(zoomed.scale).toBeGreaterThan(fit.scale);

    // Drilldown filter from skill node
    const subFilter = drilldownFromSkillNode(nodes[1]);
    expect(subFilter.byProblem).toBe(true);
    expect(subFilter.verdict).toBe("AC");
    expect(subFilter.tag).toBe("data structures");

    // Optimistic manual status update (self-assessed vs learning vs auto)
    const baseProg: TrainingProgression = {
      active_preset_id: "builtin:xcpc-default",
      active_preset_name: "Default",
      available_presets: [],
      tree_summary: {
        total_nodes: 4,
        lit_nodes: 2,
        mastered_nodes: 1,
        proven_mastered_nodes: 1,
        proficient_nodes: 1,
        novice_nodes: 0,
        learning_nodes: 0,
        untouched_nodes: 2,
        verified_snippets_total: 0,
      },
      domains: [
        {
          id: "ds",
          name: "DS",
          order: 1,
          total_nodes: 4,
          lit_nodes: 2,
          mastered_nodes: 1,
          verified_snippets: 0,
          has_recommended_next: true,
          unique_solves: 20,
        },
      ],
      nodes,
      recommended_next_ids: ["hjt"],
      achievement_summary: {
        total_count: 0,
        unlocked_count: 0,
        earned_tiers: 0,
        total_tiers: 0,
        unread_count: 0,
      },
      achievements: [],
      newly_unlocked: [],
    };
    const asMastered = applyOptimisticSkillStatus(baseProg, "hjt", "mastered");
    const hjtM = asMastered.nodes.find((n) => n.id === "hjt")!;
    expect(hjtM.level).toBe("mastered");
    expect(hjtM.self_assessed).toBe(true);
    expect(asMastered.tree_summary.lit_nodes).toBe(3);

    const asLearning = applyOptimisticSkillStatus(asMastered, "hjt", "learning");
    expect(asLearning.nodes.find((n) => n.id === "hjt")!.level).toBe("learning");
    expect(asLearning.tree_summary.learning_nodes).toBe(1);

    // Achievement filtering & toast formatting
    const achs: AchievementState[] = [
      {
        id: "ac-volume",
        title: { zh: "千题之路", en: "Road to 1000" },
        description: "",
        icon: "trophy",
        kind: "tiered",
        hidden_hint: "",
        unit: "",
        tiers: [50, 200, 500, 1000],
        display_tier: 2,
        current_tier: 2,
        max_tier: 4,
        unlocked: true,
        is_new: true,
        current_value: 220,
        tier_unlocks: [],
      },
      {
        id: "streak",
        title: { zh: "日拱一卒", en: "Daily Streak" },
        description: "",
        icon: "flame",
        kind: "tiered",
        hidden_hint: "",
        unit: "",
        tiers: [7, 14, 30, 100],
        display_tier: 0,
        current_tier: 0,
        max_tier: 4,
        unlocked: false,
        is_new: false,
        current_value: 3,
        tier_unlocks: [],
      },
      {
        id: "midnight-ac",
        title: { zh: "深夜微光", en: "Midnight Glow" },
        description: "",
        icon: "moon",
        kind: "hidden",
        hidden_hint: "quiet hours",
        unit: "",
        tiers: [1],
        display_tier: 4,
        current_tier: 0,
        max_tier: 1,
        unlocked: false,
        is_new: false,
        current_value: 0,
        tier_unlocks: [],
      },
    ];
    expect(filterAchievements(achs, "all").length).toBe(3);
    expect(filterAchievements(achs, "unlocked").map((a) => a.id)).toEqual(["ac-volume"]);
    expect(filterAchievements(achs, "in_progress").map((a) => a.id)).toEqual(["streak"]);
    expect(filterAchievements(achs, "easter_egg").map((a) => a.id)).toEqual(["midnight-ac"]);

    expect(
      formatNewlyUnlockedToastText(
        [{ id: "midnight-ac", title: { zh: "深夜微光", en: "Midnight Glow" }, tier: 1, display_tier: 4, kind: "hidden" }],
        (lt) => resolveLocalized(lt, "zh-CN"),
        {
          single: (title) => `解锁成就：${title}`,
          multiple: (count) => `新解锁 ${count} 项成就`,
        },
      ),
    ).toBe("解锁成就：深夜微光");
    expect(
      formatNewlyUnlockedToastText(
        [
          { id: "a", title: "A", tier: 1, display_tier: 1, kind: "tiered" },
          { id: "b", title: "B", tier: 1, display_tier: 1, kind: "tiered" },
        ],
        (lt) => resolveLocalized(lt, "en"),
        {
          single: (title) => `Achievement unlocked: ${title}`,
          multiple: (count) => `${count} achievements unlocked`,
        },
      ),
    ).toBe("2 achievements unlocked");
  });

  test("TrainingView 5-tab topbar, Overview progression strip, Skill Tree inspector & Achievements markSeen flow", async () => {
    const app = await open("./training/testHarness.tsx", {
      width: 1120,
      height: 820,
      storage: { mode: "shell-populated" },
    });
    await new Promise((r) => setTimeout(r, 40));

    // 5 tabs present + unread dot on Progression tab + 48px Overview progression strip
    expect(app.shows("id:training-tab-progression")).toBe(true);
    expect(app.shows("id:training-tab-progression-dot")).toBe(true);
    expect(app.shows("id:training-progression-strip")).toBe(true);
    expect(app.shows("id:progression-strip-next-pill")).toBe(true);

    // Click Recommended Next pill on Overview strip -> jumps directly to Skill Tree with node selected
    await app.press("id:progression-strip-next-pill");
    await new Promise((r) => setTimeout(r, 30));
    expect(app.shows("id:training-skill-tree-pane")).toBe(true);
    expect(app.shows("id:progression-preset-menu")).toBe(true);
    expect(app.shows("id:skill-inspector-node-detail")).toBe(true);
    expect(app.shows("id:skill-manual-mastered")).toBe(true);

    // Toggle manual status to Mastered (optimistic + live callback)
    await app.press("id:skill-manual-mastered");
    await new Promise((r) => setTimeout(r, 30));
    expect(app.texts()).toContain("已掌握（自评）");

    // Switch to Graph domain, select node with cross-domain prereq ("bit" in "ds"), and click prereq chip -> switches back to DS & selects "bit"
    await app.press("id:skill-domain-item-graph");
    await new Promise((r) => setTimeout(r, 20));
    await app.press("id:skill-node-graph-traversal");
    await new Promise((r) => setTimeout(r, 20));
    expect(app.shows("id:skill-prereq-pill-bit")).toBe(true);
    await app.press("id:skill-prereq-pill-bit");
    await new Promise((r) => setTimeout(r, 20));
    expect(app.shows("id:skill-node-bit")).toBe(true);
    expect(app.shows("id:skill-snippet-card-fenwick-tree")).toBe(true);

    // Switch to Achievements sub-tab -> hides preset menu, reveals grid, hides locked hidden title as ？？？, and marks seen
    await app.press("id:progression-subtab-achievements");
    await new Promise((r) => setTimeout(r, 40));
    expect(app.shows("id:progression-preset-menu")).toBe(false);
    expect(app.shows("id:training-achievements-scroll")).toBe(true);
    expect(app.shows("id:achievement-card-ac-volume")).toBe(true);
    expect(app.shows("id:achievement-card-midnight-ac")).toBe(true);
    expect(app.texts()).toContain("？？？");
    expect(app.texts()).toContain("seen:1");
    // Unread dot clears after opening Achievements
    expect(app.shows("id:training-tab-progression-dot")).toBe(false);
  });
});
