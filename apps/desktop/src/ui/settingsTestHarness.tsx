// Headless test harness for `SettingsView.test.tsx` (AppearancePane theme presets).

import { mount, signal, Text, View } from "nsh";
import { languagePref } from "./i18n";
import { AppearancePane } from "./SettingsView";
import { activeThemePreset, hasCustomColorOverrides, type ThemePresetId } from "./theme";
import { FONT_SIZE, SPACE } from "./tokens";

// Pin locale so headless tests do not depend on CI's C.UTF-8 environment.
languagePref.set("zh-CN");
activeThemePreset.set("default");
hasCustomColorOverrides.set(false);

export default function SettingsTestHarness() {
  const lastSelected = signal<string>("");
  const failNext = signal<boolean>(false);

  const onSelectPreset = (id: ThemePresetId) => {
    lastSelected.set(id);
    if (failNext()) {
      return { ok: false, code: "io", error: "disk full" };
    }
    activeThemePreset.set(id);
    return { ok: true };
  };

  return (
    <View style={{ flex: 1, padding: SPACE[16], gap: SPACE[12] }} class="bg-card">
      <View style={{ flexDirection: "row", gap: SPACE[8] }}>
        <View
          testID="harness-toggle-custom-overrides"
          onPress={() => hasCustomColorOverrides.set(!hasCustomColorOverrides())}
          style={{ width: 8, height: 8 }}
        />
        <View
          testID="harness-toggle-locale"
          onPress={() => languagePref.set(languagePref() === "zh-CN" ? "en" : "zh-CN")}
          style={{ width: 8, height: 8 }}
        />
        <View
          testID="harness-toggle-fail"
          onPress={() => failNext.set(!failNext())}
          style={{ width: 8, height: 8 }}
        />
        <Text testID="harness-last-selected" style={{ fontSize: FONT_SIZE.micro }}>
          {lastSelected()}
        </Text>
      </View>
      <AppearancePane onSelectPreset={onSelectPreset} />
    </View>
  );
}

mount(SettingsTestHarness);
