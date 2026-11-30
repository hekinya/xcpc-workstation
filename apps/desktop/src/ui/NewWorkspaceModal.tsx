// Modal for creating a new workspace (Phase 8E-UI C-5):
// Step 1 ("intent"): two large cards — "刷题训练" (directly pick folder -> empty workspace
//   with default template -> land in Training empty state) and "出题与排版" (step 2).
// Step 2 ("authoring"): choose default publishing template (XCPC `olymp-classic` or
//   OI `cnoi-classic`) and initialize from built-in example or empty workspace -> land in Library.

import { colorScheme, effect, signal, Text, View } from "nsh";
import { t, type MessageKey } from "./i18n";
import { Icon, type IconName } from "./Icon";
import { FOCUS_RING, IconBtn, tip } from "./kit";
import { Modal } from "./Modal";
import { newWorkspace, openExampleWorkspace } from "./store";
import { colorTransition, CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE } from "./tokens";
import { zhEn } from "./training/locale";

type DefaultTemplate = "olymp-classic" | "cnoi-classic";
type ModalStep = "intent" | "authoring";

interface TemplateChoice {
  readonly id: DefaultTemplate;
  readonly labelKey: MessageKey;
  readonly sub: string;
}

const TEMPLATES: readonly TemplateChoice[] = [
  { id: "olymp-classic", labelKey: "newWorkspace.tpl.olympClassic", sub: "olymp-classic" },
  { id: "cnoi-classic", labelKey: "newWorkspace.tpl.cnoiClassic", sub: "cnoi-classic" },
];

interface ChoiceOption {
  readonly id: "template" | "empty";
  readonly testID: string;
  readonly icon: IconName;
  readonly titleKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly run: () => void;
}

export function NewWorkspaceModal(props: { open: boolean; onClose: () => void }) {
  const dark = () => colorScheme() === "dark";
  const step = signal<ModalStep>("intent");
  const selectedTemplate = signal<DefaultTemplate>("olymp-classic");

  effect(() => {
    if (props.open) {
      step.set("intent");
    }
  });

  const options: readonly ChoiceOption[] = [
    {
      id: "template",
      testID: "new-workspace-template",
      icon: "fileText",
      titleKey: "newWorkspace.fromExample.title",
      descriptionKey: "newWorkspace.fromExample.desc",
      run: () => {
        const tpl = selectedTemplate();
        props.onClose();
        void openExampleWorkspace(tpl);
      },
    },
    {
      id: "empty",
      testID: "new-workspace-empty",
      icon: "folderPlus",
      titleKey: "newWorkspace.empty.title",
      descriptionKey: "newWorkspace.empty.desc",
      run: () => {
        const tpl = selectedTemplate();
        props.onClose();
        void newWorkspace(tpl, { initialSpace: "problems" });
      },
    },
  ];

  const startTrainingWorkspace = () => {
    props.onClose();
    void newWorkspace(undefined, { initialSpace: "training" });
  };

  return (
    <Modal open={props.open} onClose={props.onClose} width={480}>
      <View testID="new-workspace-modal" style={{ padding: SPACE[16], gap: SPACE[12] }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
            <If when={step() === "authoring"}>
              <IconBtn
                testID="new-workspace-back"
                icon="arrowLeft"
                size="sm"
                tooltip={tip(t("common.back"))}
                onPress={() => step.set("intent")}
              />
            </If>
            <Text style={{ fontSize: FONT_SIZE.strong, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
              {step() === "intent"
                ? t("newWorkspace.title")
                : zhEn("出题与排版", "Problem Authoring")}
            </Text>
          </View>
          <IconBtn icon="x" size="sm" tooltip={tip(t("common.close"), "escape")} onPress={props.onClose} />
        </View>

        <If
          when={step() === "intent"}
          else={
            <>
              <View style={{ gap: SPACE[6] }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: FONT_SIZE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
                    {t("newWorkspace.defaultTemplate")}
                  </Text>
                  <Text style={{ fontSize: FONT_SIZE.caption }} class="text-muted-foreground">
                    {t("newWorkspace.defaultTemplateHint")}
                  </Text>
                </View>
                <View
                  style={{ flexDirection: "row", gap: SPACE[6], padding: SPACE[4], borderRadius: RADIUS.md }}
                  class={dark() ? "bg-background border border-border" : "bg-muted border border-border"}
                >
                  <Each of={TEMPLATES} key={(tpl) => tpl.id}>
                    {(tpl) => {
                      const active = () => selectedTemplate() === tpl().id;
                      return (
                        <View
                          testID={`new-workspace-tpl-${tpl().id}`}
                          onPress={() => selectedTemplate.set(tpl().id)}
                          class={
                            active()
                              ? dark()
                                ? `bg-accent border border-border ${FOCUS_RING}`
                                : `bg-card border border-border ${FOCUS_RING}`
                              : dark()
                                ? `hover:bg-muted/80 ${FOCUS_RING}`
                                : `hover:bg-background/50 ${FOCUS_RING}`
                          }
                          style={{
                            flex: 1,
                            borderRadius: RADIUS.sm,
                            paddingTop: SPACE[8],
                            paddingBottom: SPACE[8],
                            paddingLeft: SPACE[12],
                            paddingRight: SPACE[12],
                            alignItems: "center",
                            gap: SPACE[2],
                            borderWidth: active() ? 1 : 0,
                            ...colorTransition(),
                          }}
                        >
                          <Text
                            style={{
                              fontSize: FONT_SIZE.caption,
                              fontWeight: active() ? FONT_WEIGHT.semibold : FONT_WEIGHT.regular,
                              lineHeight: LINE_HEIGHT.caption,
                            }}
                            class={active() ? "text-foreground" : "text-secondary-foreground"}
                          >
                            {t(tpl().labelKey)}
                          </Text>
                          <Text style={{ fontSize: FONT_SIZE.micro, lineHeight: LINE_HEIGHT.micro }} class="text-muted-foreground">
                            {tpl().sub}
                          </Text>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>

              <View style={{ gap: SPACE[8] }}>
                <Each of={options} key={(o) => o.id}>
                  {(opt) => {
                    const isTemplate = () => opt().id === "template";
                    return (
                      <View
                        testID={opt().testID}
                        onPress={() => opt().run()}
                        class={`bg-muted/60 border border-border hover:bg-muted active:bg-accent ${FOCUS_RING}`}
                        style={{
                          borderRadius: RADIUS.lg,
                          paddingTop: SPACE[12],
                          paddingBottom: SPACE[12],
                          paddingLeft: SPACE[12],
                          paddingRight: SPACE[12],
                          flexDirection: "row",
                          alignItems: "center",
                          gap: SPACE[12],
                          ...colorTransition(),
                        }}
                      >
                        <View
                          class="bg-muted border border-border"
                          style={{
                            width: 34,
                            height: CONTROL.lg,
                            borderRadius: RADIUS.md,
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <Icon name={opt().icon} size="md" tone={isTemplate() ? "primary" : "secondary-foreground"} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: SPACE[2] }}>
                          <Text style={{ fontSize: FONT_SIZE.body, fontWeight: FONT_WEIGHT.semibold, lineHeight: LINE_HEIGHT.body }} class="text-foreground">
                            {t(opt().titleKey)}
                          </Text>
                          <Text style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.caption }} class="text-muted-foreground">
                            {t(opt().descriptionKey)}
                          </Text>
                        </View>
                        <Icon name="chevronRight" size="md" tone="muted-foreground" />
                      </View>
                    );
                  }}
                </Each>
              </View>
            </>
          }
        >
          {/* Step 1: Two large intent cards */}
          <View style={{ flexDirection: "row", gap: SPACE[12] }}>
            <View
              testID="new-workspace-intent-training"
              onPress={startTrainingWorkspace}
              class={`bg-muted/60 border border-border hover:bg-muted active:bg-accent ${FOCUS_RING}`}
              style={{
                flex: 1,
                borderRadius: RADIUS.lg,
                padding: SPACE[16],
                gap: SPACE[12],
                ...colorTransition(),
              }}
            >
              <View
                class="bg-card border border-border"
                style={{
                  width: 36,
                  height: 36, // token-exempt: intent card icon box
                  borderRadius: RADIUS.md,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="activity" size="lg" tone="primary" />
              </View>
              <View style={{ gap: SPACE[4] }}>
                <Text
                  style={{ fontSize: FONT_SIZE.strong, lineHeight: LINE_HEIGHT.strong, fontWeight: FONT_WEIGHT.semibold }}
                  class="text-foreground"
                >
                  {zhEn("刷题训练", "Practice & Training")}
                </Text>
                <Text
                  style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.body }}
                  class="text-muted-foreground"
                >
                  {zhEn(
                    "绑定 OJ 账号同步提交，追踪技能树与刷题进度。",
                    "Connect OJ accounts to sync submissions and track your skill tree.",
                  )}
                </Text>
              </View>
            </View>

            <View
              testID="new-workspace-intent-authoring"
              onPress={() => step.set("authoring")}
              class={`bg-muted/60 border border-border hover:bg-muted active:bg-accent ${FOCUS_RING}`}
              style={{
                flex: 1,
                borderRadius: RADIUS.lg,
                padding: SPACE[16],
                gap: SPACE[12],
                ...colorTransition(),
              }}
            >
              <View
                class="bg-card border border-border"
                style={{
                  width: 36,
                  height: 36, // token-exempt: intent card icon box
                  borderRadius: RADIUS.md,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="fileText" size="lg" tone="secondary-foreground" />
              </View>
              <View style={{ gap: SPACE[4] }}>
                <Text
                  style={{ fontSize: FONT_SIZE.strong, lineHeight: LINE_HEIGHT.strong, fontWeight: FONT_WEIGHT.semibold }}
                  class="text-foreground"
                >
                  {zhEn("出题与排版", "Problem Authoring")}
                </Text>
                <Text
                  style={{ fontSize: FONT_SIZE.caption, lineHeight: LINE_HEIGHT.body }}
                  class="text-muted-foreground"
                >
                  {zhEn(
                    "撰写题面与题解、组卷排版并导出 PDF 或数据包。",
                    "Write statements and editorials, compose contests, and export PDFs.",
                  )}
                </Text>
              </View>
            </View>
          </View>
        </If>
      </View>
    </Modal>
  );
}
