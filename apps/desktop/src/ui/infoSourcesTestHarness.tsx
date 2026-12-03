// Headless test harness for the info source manager (Phase 9D §4.5): one source of each kind, the
// directory one from a plugin; the dialog opens on 动态 as if from that segment.

import { mount, View } from "nsh";
import { languagePref } from "./i18n";
import { SourceManagerModal } from "./info/SourceManagerModal";
import type { InfoSource } from "./info/types";

languagePref.set("zh-CN");

const base = { enabled: true, ttl_seconds: 1800, consecutive_failures: 0, created_at: 1700000000 };

const SOURCES: InfoSource[] = [
  { ...base, id: "feed-1", kind: "feed_url", name: "选手博客", url: "https://blog.example.com/feed.xml" },
  { ...base, id: "nav-1", kind: "plugin_nav", name: "ACMer.info", plugin_id: "acmer-info" },
  { ...base, id: "board-1", kind: "xcpcio_board", name: "XCPCIO 榜单", url: "https://board.xcpcio.com/" },
];

const noop = () => {};

export default function InfoSourcesTestHarness() {
  return (
    <View style={{ flex: 1 }} class="bg-card">
      <SourceManagerModal open initialMode="feed" onClose={noop} sources={SOURCES} onChanged={noop} onGoToTools={noop} />
    </View>
  );
}

mount(InfoSourcesTestHarness);
