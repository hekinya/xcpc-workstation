// Headless harness for `withSidebar.test.tsx` (Phase 9D G-4): a standard sidebar beside a main
// column whose toolbar ends with a right-aligned action, and a toggle that collapses it.

import "./theme";
import { mount, signal, View } from "nsh";
import { Btn } from "./kit";
import { Spacer, Toolbar, WithSidebar } from "./layout";

const open = signal(true);

function App() {
  return (
    <View style={{ flex: 1, flexDirection: "row" }}>
      <WithSidebar open={open()} testID="side" sidebar={<View style={{ flex: 1 }} />}>
        <View testID="main" style={{ flex: 1, minWidth: 0 }}>
          <Toolbar>
            <Btn testID="toggle" variant="outline" label="toggle" onPress={() => open.set(!open())} />
            <Spacer />
            <Btn testID="right" variant="outline" label="right" />
          </Toolbar>
        </View>
      </WithSidebar>
    </View>
  );
}

mount(App);
