// Modal for starting a local Virtual Participation (VP) session (`docs/specs/info/board-vp.md` §5.1).
// Supports team name, freeze simulation toggle (default ON), scoring ruleset (`original | icpc | ccpc2026`),
// and optional 1–3 `oj_source` bindings pre-populated with configured OJ plugins/handles.

import { effect, signal, Text, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "../i18n";
import { Btn, FOCUS_RING, IconBtn, Segmented, tip, TruncText } from "../kit";
import { DialogHeader, Modal } from "../Modal";
import { cachedPluginsOverview, preview, refreshPluginsOverview } from "../store";
import { CONTROL, FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, RADIUS, SPACE, TYPE } from "../tokens";
import { normalizeVpOjBindings, parseInfoReport, validateVpStartForm } from "./infoLogic";
import type { BoardContestSummary, BoardRuleSet, VpOjBinding, VpSession } from "./types";

interface ConfiguredOjPlugin {
  id: string;
  name: string;
  handle: string;
}

function loadConfiguredOjPlugins(): ConfiguredOjPlugin[] {
  const overview = cachedPluginsOverview() ?? refreshPluginsOverview(false);
  return overview.plugins
    .filter((p) => p.enabled && p.capabilities.includes("oj_source"))
    .map((p) => ({
      id: p.id,
      name: p.name,
      handle: (p as { handle?: string | null }).handle?.trim() ?? "",
    }));
}

export function StartVpModal(props: {
  open: boolean;
  contest: BoardContestSummary | null;
  onClose: () => void;
  onStarted: (session: VpSession) => void;
}) {
  const teamName = signal("Virtual Team");
  const applyFreeze = signal(true);
  const ruleSet = signal<BoardRuleSet>("original");
  const bindings = signal<VpOjBinding[]>([]);
  const ojPlugins = signal<ConfiguredOjPlugin[]>([]);
  const formError = signal<string | undefined>(undefined);
  const submitting = signal(false);

  effect(() => {
    if (props.open) {
      const plugins = loadConfiguredOjPlugins();
      ojPlugins.set(plugins);
      const defaultHandle = plugins.find((p) => p.handle)?.handle;
      teamName.set(defaultHandle || "Virtual Team");
      applyFreeze.set(true);
      ruleSet.set("original");
      bindings.set([]);
      formError.set(undefined);
      submitting.set(false);
    }
  });

  function addBindingRow() {
    if (bindings().length >= 3) return;
    const plugins = ojPlugins();
    const first = plugins[0];
    bindings.set([
      ...bindings(),
      {
        platform: first?.id ?? "",
        handle: first?.handle ?? "",
        external_contest_id: "",
      },
    ]);
  }

  function updateBinding(index: number, patch: Partial<VpOjBinding>) {
    bindings.set(bindings().map((b, i) => (i === index ? { ...b, ...patch } : b)));
    if (formError()) formError.set(undefined);
  }

  function removeBinding(index: number) {
    bindings.set(bindings().filter((_, i) => i !== index));
    if (formError()) formError.set(undefined);
  }

  function handleStart() {
    if (!props.contest || submitting()) return;
    const err = validateVpStartForm(teamName(), bindings());
    if (err === "team_required") {
      formError.set(t("info.vp.modal.teamRequired"));
      return;
    }
    if (err === "binding_incomplete") {
      formError.set(t("info.vp.modal.bindingIncomplete"));
      return;
    }
    formError.set(undefined);
    submitting.set(true);
    try {
      const payload = {
        contest_id: props.contest.id,
        team_name: teamName().trim(),
        apply_freeze: applyFreeze(),
        rule_set: ruleSet(),
        oj_bindings: normalizeVpOjBindings(bindings()),
      };
      const res = preview.infoStartVp(JSON.stringify(payload));
      if (!res.ok) {
        formError.set(res.error ?? t("info.board.standingsError"));
        return;
      }
      const session = parseInfoReport<VpSession | null>(res, null);
      if (!session) {
        formError.set(t("info.board.standingsError"));
        return;
      }
      props.onStarted(session);
    } finally {
      submitting.set(false);
    }
  }

  return (
    <Modal open={props.open} onClose={props.onClose} width={540} testID="vp-start-modal">
      <View style={{ padding: SPACE[20], gap: SPACE[16] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[12] }}>
          <View style={{ flex: 1 }}>
            <DialogHeader
              icon="play"
              title={t("info.vp.modal.title")}
              description={props.contest?.title ?? ""}
            />
          </View>
          <IconBtn icon="x" tone="muted-foreground" tooltip={tip(t("common.close"))} onPress={props.onClose} />
        </View>

        {/* Team name */}
        <View style={{ gap: SPACE[6] }}>
          <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
            {t("info.vp.modal.teamName")}
          </Text>
          <View
            class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
            style={{ height: CONTROL.md, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[8], justifyContent: "center" }}
          >
            <Input
              testID="vp-start-team-input"
              value={teamName()}
              placeholder={t("info.vp.modal.teamPlaceholder")}
              onChange={(e) => {
                teamName.set(e.value);
                if (formError()) formError.set(undefined);
              }}
              onSubmit={handleStart}
              class="bg-transparent text-foreground placeholder:text-muted-foreground"
              style={{ height: CONTROL.sm, fontSize: FONT_SIZE.body }}
            />
          </View>
        </View>

        {/* Rule set */}
        <View style={{ gap: SPACE[6] }}>
          <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
            {t("info.vp.modal.ruleSet")}
          </Text>
          <Segmented
            autoWidth
            items={[
              { value: "original" as const, label: t("info.board.rule.original"), testID: "vp-rule-original" },
              { value: "icpc" as const, label: t("info.board.rule.icpc"), testID: "vp-rule-icpc" },
              { value: "ccpc2026" as const, label: t("info.board.rule.ccpc2026"), testID: "vp-rule-ccpc2026" },
            ]}
            value={ruleSet()}
            onChange={(v) => ruleSet.set(v)}
          />
        </View>

        {/* Freeze toggle */}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[12] }}>
          <View style={{ flex: 1, gap: SPACE[2] }}>
            <Text style={{ ...TYPE.body, fontWeight: FONT_WEIGHT.semibold }} class="text-foreground">
              {t("info.vp.modal.applyFreeze")}
            </Text>
            <Text style={TYPE.caption} class="text-muted-foreground">
              {t("info.vp.modal.applyFreezeDesc")}
            </Text>
          </View>
          <Switch
            testID="vp-start-freeze-switch"
            checked={applyFreeze()}
            onChange={(e) => applyFreeze.set(e.checked)}
            trackClass="w-8 h-[18px] rounded-full bg-input checked:bg-primary transition-colors duration-[120ms]"
            thumbClass="size-[14px] m-[2px] rounded-full bg-white shadow-sm checked:translate-x-[14px] transition-transform duration-[120ms]"
          />
        </View>

        {/* Optional OJ bindings (up to 3) */}
        <View style={{ gap: SPACE[8] }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: SPACE[8] }}>
            <Text style={{ ...TYPE.caption, fontWeight: FONT_WEIGHT.semibold }} class="text-secondary-foreground">
              {t("info.vp.modal.ojBindings")}
            </Text>
            {bindings().length < 3 ? (
              <Btn
                testID="vp-start-add-binding"
                size="sm"
                variant="ghost"
                icon="plus"
                label={t("info.vp.modal.addBinding")}
                onPress={addBindingRow}
              />
            ) : null}
          </View>

          {bindings().map((b, idx) => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: SPACE[6] }}>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ flex: 1, height: CONTROL.sm, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[6], justifyContent: "center" }}
              >
                <Input
                  testID={`vp-binding-platform-${idx}`}
                  value={b.platform}
                  placeholder={t("info.vp.modal.platformPlaceholder")}
                  onChange={(e) => updateBinding(idx, { platform: e.value })}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                />
              </View>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ flex: 1, height: CONTROL.sm, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[6], justifyContent: "center" }}
              >
                <Input
                  testID={`vp-binding-handle-${idx}`}
                  value={b.handle}
                  placeholder={t("info.vp.modal.handlePlaceholder")}
                  onChange={(e) => updateBinding(idx, { handle: e.value })}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                />
              </View>
              <View
                class={`bg-card border border-border focus-within:border-primary ${FOCUS_RING}`}
                style={{ flex: 1, height: CONTROL.sm, borderRadius: RADIUS.sm, paddingHorizontal: SPACE[6], justifyContent: "center" }}
              >
                <Input
                  testID={`vp-binding-contest-${idx}`}
                  value={b.external_contest_id}
                  placeholder={t("info.vp.modal.contestIdPlaceholder")}
                  onChange={(e) => updateBinding(idx, { external_contest_id: e.value })}
                  class="bg-transparent text-foreground placeholder:text-muted-foreground"
                  style={{ height: CONTROL.sm - 4, fontSize: FONT_SIZE.caption }}
                />
              </View>
              <IconBtn
                size="sm"
                icon="x"
                tone="muted-foreground"
                tooltip={tip(t("common.delete"))}
                onPress={() => removeBinding(idx)}
              />
            </View>
          ))}
        </View>

        {/* Fixed error slot */}
        <View style={{ height: LINE_HEIGHT.caption }}>
          <TruncText testID="vp-start-error" style={{ ...TYPE.caption, numberOfLines: 1, textOverflow: "ellipsis" }} class="text-destructive">
            {formError() ?? ""}
          </TruncText>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: SPACE[8] }}>
          <Btn variant="outline" label={t("common.cancel")} onPress={props.onClose} />
          <Btn
            testID="vp-start-submit"
            variant="primary"
            icon="play"
            label={t("info.vp.modal.start")}
            disabled={submitting()}
            onPress={handleStart}
          />
        </View>
      </View>
    </Modal>
  );
}
