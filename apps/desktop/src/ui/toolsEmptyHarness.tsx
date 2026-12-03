// Headless harness for `tools.test.tsx` (Phase 9D §5.3): the Tools space with no tool plugins
// installed, plus a probe line showing where「获取工具」navigated.

import "./theme";
import { mount, Text, View } from "nsh";
import { extensionsFilter, settingsSection, space } from "./store";
import { ToolsView } from "./ToolsView";

function App() {
  return (
    <View style={{ flex: 1, flexDirection: "column" }}>
      <Text testID="probe">{`${space()}/${settingsSection()}/${extensionsFilter()}`}</Text>
      <View style={{ flex: 1, flexDirection: "row" }}>
        <ToolsView active />
      </View>
    </View>
  );
}

mount(App);
