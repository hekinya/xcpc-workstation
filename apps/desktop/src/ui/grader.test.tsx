import { describe, expect, open, test } from "nsh/test";

describe("Functional Grader authoring UI (Step 4)", () => {
  test("hides Grader entry when OFF, toggles Standalone <-> Function with confirmation, supports file tab CRUD and error jump", async () => {
    const app = await open("./studio/graderTestHarness.tsx", {
      width: 1120,
      height: 760,
      platform: "linux",
    });
    await app.wait(60);

    // 1. Function mode OFF: Grader entry is completely hidden from sidebar.
    expect(app.shows("id:tree-item-grader")).toBe(false);
    expect(app.texts()).toContain("传统");

    // 2. Open 「题型」 and switch Standalone -> Function.
    await app.press("id:tree-item-type");
    await app.wait(40);
    expect(app.shows("id:submission-mode-standalone")).toBe(true);
    expect(app.shows("id:submission-mode-function")).toBe(true);

    await app.press("id:submission-mode-function");
    await app.wait(60);

    // Summary updates to 「函数实现」 and 「交互库」 appears in sidebar.
    expect(app.texts()).toContain("函数实现");
    expect(app.shows("id:tree-item-grader")).toBe(true);

    // 3. Open 「交互库」: shows grader.cpp + guess.h tabs + Create sample grader button.
    await app.press("id:tree-item-grader");
    await app.wait(60);
    expect(app.shows("id:grader-detail-view")).toBe(true);
    expect(app.shows("id:grader-tab-grader.cpp")).toBe(true);
    expect(app.shows("id:grader-tab-guess.h")).toBe(true);
    expect(app.shows("id:grader-create-sample-btn")).toBe(true);

    // 4. Create sample_grader.cpp via button -> tab appears and create button hides.
    await app.press("id:grader-create-sample-btn");
    await app.wait(60);
    expect(app.shows("id:grader-tab-sample_grader.cpp")).toBe(true);
    expect(app.shows("id:grader-create-sample-btn")).toBe(false);

    // 5. Switch to header tab and verify rename & delete controls are available.
    await app.press("id:grader-tab-guess.h");
    await app.wait(40);
    expect(app.shows("id:grader-rename-header-btn")).toBe(true);
    expect(app.shows("id:grader-delete-header-btn")).toBe(true);

    // 6. Inject sample_grader_compile error while on 「题型」, press StatusSlot -> 「前往」 jumps to sample_grader.cpp.
    await app.press("id:tree-item-type");
    await app.wait(40);
    await app.press("id:inject-sample-grader-error");
    await app.wait(60);
    await app.press("id:build-status-slot");
    await app.wait(60);
    await app.press("前往");
    await app.wait(60);
    expect(app.shows("id:grader-detail-view")).toBe(true);
    expect(app.texts()).toContain("grader/sample_grader.cpp");

    // 7. Delete sample_grader.cpp via confirmation modal -> tab disappears & Create button returns.
    await app.press("id:grader-delete-sample-btn");
    await app.wait(40);
    expect(app.shows("id:confirm-package-delete-modal")).toBe(true);
    await app.press("id:confirm-package-delete-btn");
    await app.wait(60);
    expect(app.shows("id:grader-tab-sample_grader.cpp")).toBe(false);
    expect(app.shows("id:grader-create-sample-btn")).toBe(true);

    // 8. Switch Function -> Standalone: must show confirmation dialog first, not silently delete.
    await app.press("id:tree-item-type");
    await app.wait(40);
    await app.press("id:submission-mode-standalone");
    await app.wait(40);
    expect(app.shows("id:confirm-package-delete-modal")).toBe(true);
    expect(app.shows("id:tree-item-grader")).toBe(true);

    // Confirm deletion -> grader/ removed, sidebar entry hidden again.
    await app.press("id:confirm-package-delete-btn");
    await app.wait(60);
    expect(app.shows("id:tree-item-grader")).toBe(false);
    expect(app.texts()).toContain("传统");
  });
});
