import { describe, expect, open, test } from "nsh/test";
import { EMPTY_ANCHOR } from "./layout";

describe("EmptyState panel anchor (Phase 9D G-2)", () => {
  test("the icon top sits at the same panel height with or without a toolbar above", async () => {
    const app = await open("./emptyStateHarness.tsx", { width: 960, height: 600, platform: "linux" });
    await app.wait(50);
    const bare = app.layout("id:bare-icon");
    const tooled = app.layout("id:tooled-icon");
    const row = app.layout("id:row-icon");
    expect(bare).not.toBeNull();
    expect(tooled).not.toBeNull();
    expect(row).not.toBeNull();
    const target = 600 * EMPTY_ANCHOR;
    expect(Math.abs(bare!.y - target)).toBeLessThan(1.5);
    expect(Math.abs(tooled!.y - target)).toBeLessThan(1.5);
    expect(Math.abs(row!.y - target)).toBeLessThan(1.5);
  });
});
