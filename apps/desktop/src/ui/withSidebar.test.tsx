import { describe, expect, open, test } from "nsh/test";
import { SIDEBAR } from "./tokens";

function expectNear(actual: number, want: number) {
  expect(Math.abs(actual - want)).toBeLessThan(1);
}

// Headless runs finish native animations at once, so these check where things land; the slide
// itself (no jump while it runs) is checked on the real window (spec §6).
describe("WithSidebar (Phase 9D G-4)", () => {
  test("collapsing hands the whole width to the main column, expanding takes it back", async () => {
    const app = await open("./withSidebarHarness.tsx", { width: 960, height: 400, platform: "linux", clock: {} });
    await app.wait(50);
    expectNear(app.layout("id:side")!.width, SIDEBAR.standard);
    expectNear(app.layout("id:main")!.width, 960 - SIDEBAR.standard);
    const rightX = app.layout("id:right")!.x;

    await app.press("id:toggle");
    expectNear(app.layout("id:main")!.width, 960);
    await app.waitUntil(() => app.layout("id:side") === null);
    expectNear(app.layout("id:right")!.x, rightX);

    await app.press("id:toggle");
    await app.waitUntil(() => {
      const main = app.layout("id:main");
      return main !== null && Math.abs(main.width - (960 - SIDEBAR.standard)) < 1;
    });
    expectNear(app.layout("id:side")!.width, SIDEBAR.standard);
    expectNear(app.layout("id:right")!.x, rightX);
  });

  test("a toggle mid-motion settles open with the sidebar docked", async () => {
    const app = await open("./withSidebarHarness.tsx", { width: 960, height: 400, platform: "linux", clock: {} });
    await app.wait(50);
    await app.press("id:toggle");
    await app.press("id:toggle");
    await app.waitUntil(() => {
      const main = app.layout("id:main");
      return main !== null && Math.abs(main.width - (960 - SIDEBAR.standard)) < 1;
    });
    expectNear(app.layout("id:side")!.x, 0);
    expectNear(app.layout("id:main")!.width, 960 - SIDEBAR.standard);
  });
});
