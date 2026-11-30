import { describe, expect, open, test } from "nsh/test";
import { resolveTruncTextClass } from "./kit";

describe("TruncText (Phase 6F §1)", () => {
  async function tooltipShownFor(id: string): Promise<boolean> {
    const app = await open("./truncTextHarness.tsx", { width: 480, height: 320, platform: "linux" });
    await app.wait(50);
    const before = app.texts().length;
    await app.hover(`id:${id}`);
    await app.wait(800);
    return app.texts().length > before;
  }

  test("a cut-off single line shows its full text on hover", async () => {
    expect(await tooltipShownFor("cut")).toBe(true);
  });

  test("a single line that fits, stretched or hugging its content, shows no tooltip", async () => {
    expect(await tooltipShownFor("fits")).toBe(false);
    expect(await tooltipShownFor("hug")).toBe(false);
  });

  test("a cut-off multi-line text shows its full text on hover", async () => {
    expect(await tooltipShownFor("cut2")).toBe(true);
  });

  test("defaults to text-foreground when no explicit color class or inline color is given", () => {
    expect(resolveTruncTextClass(undefined, undefined)).toBe("text-foreground");
    expect(resolveTruncTextClass("", {})).toBe("text-foreground");
    expect(resolveTruncTextClass("text-sm text-center text-ellipsis")).toBe("text-sm text-center text-ellipsis text-foreground");
    expect(resolveTruncTextClass("text-xs text-nowrap text-balance text-left")).toBe("text-xs text-nowrap text-balance text-left text-foreground");
    expect(resolveTruncTextClass("text-[13px] hover:text-primary")).toBe("text-[13px] hover:text-primary text-foreground");
  });

  test("preserves explicit text color classes and inline style colors", () => {
    expect(resolveTruncTextClass("text-muted-foreground")).toBe("text-muted-foreground");
    expect(resolveTruncTextClass("text-sm text-secondary-foreground")).toBe("text-sm text-secondary-foreground");
    expect(resolveTruncTextClass("text-primary")).toBe("text-primary");
    expect(resolveTruncTextClass("text-destructive/80")).toBe("text-destructive/80");
    expect(resolveTruncTextClass("text-[#ffffff]")).toBe("text-[#ffffff]");
    expect(resolveTruncTextClass("text-sm", { color: "#112233" })).toBe("text-sm");
    expect(resolveTruncTextClass(undefined, [{ fontSize: 13 }, { color: "#112233" }])).toBe("");
  });
});
