// Library group sidebar on the shared `Sidebar` (Phase 8F-Refine G-3 / G-4): no top toolbar,
// the list starts at the top, and 「+ 新建分组」 sits in the fixed bottom action row.

import { Scroll, Text, View, type ContextMenuEvent } from "nsh";
import { Menu as DesktopMenu } from "nsh/desktop";
import type { GroupSummaryJs } from "xcpc-workstation/native";
import { t } from "../i18n";
import { Icon, type IconName } from "../Icon";
import { FOCUS_RING, tip, TruncText } from "../kit";
import { createListMotion, Sidebar, SidebarAction } from "../layout";
import { colorTransition } from "../tokens";

import { CONTROL, FONT_SIZE, LINE_HEIGHT, RADIUS, SPACE } from "../tokens";
export type SidebarGroupSelection =
  | { kind: "all" }
  | { kind: "ungrouped" }
  | { kind: "named"; name: string };

function SidebarRow(props: {
  icon?: IconName;
  label: string;
  count: number;
  active: boolean;
  onPress: () => void;
  onContextMenu?: (e: ContextMenuEvent) => void;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      onPress={props.onPress}
      onContextMenu={props.onContextMenu}
      class={
        props.active
          ? `bg-accent ${FOCUS_RING}`
          : `hover:bg-muted active:bg-accent ${FOCUS_RING}`
      }
      style={{
        height: CONTROL.md,
        paddingLeft: SPACE[8],
        paddingRight: SPACE[8],
        borderRadius: RADIUS.sm,
        flexDirection: "row",
        alignItems: "center",
        gap: SPACE[8],
        minWidth: 0,
        ...colorTransition(),
      }}
    >
      {props.icon && (
        <Icon
          name={props.icon}
          size="sm"
          tone={props.active ? "foreground" : "muted-foreground"}
        />
      )}
      <TruncText
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: FONT_SIZE.body,
          lineHeight: LINE_HEIGHT.body,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
        class={props.active ? "text-foreground" : "text-secondary-foreground"}
      >
        {props.label}
      </TruncText>
      <Text
        style={{ fontSize: FONT_SIZE.caption, fontVariant: ["tabular-nums"], flexShrink: 0 }}
        class={props.active ? "text-foreground" : "text-muted-foreground"}
      >
        {String(props.count)}
      </Text>
    </View>
  );
}

export function GroupSidebar(props: {
  open: boolean;
  selection: SidebarGroupSelection;
  onSelect: (sel: SidebarGroupSelection) => void;
  totalCount: number;
  ungroupedCount: number;
  groups: readonly GroupSummaryJs[];
  readOnly: boolean;
  onNewGroup: () => void;
  onRenameGroup: (name: string) => void;
  onDeleteGroup: (name: string) => void;
}) {
  const groupListMotion = createListMotion();
  groupListMotion.watchKeys(() => props.groups.map((g) => g.name));

  const openGroupMenu = (name: string, x: number, y: number) => {
    const ro = props.readOnly;
    void DesktopMenu.popup(
      [
        {
          label: t("library.sidebar.renameGroup"),
          disabled: ro,
          onSelect: () => props.onRenameGroup(name),
        },
        {
          label: t("library.sidebar.deleteGroup"),
          disabled: ro,
          destructive: true,
          onSelect: () => props.onDeleteGroup(name),
        },
      ],
      { x, y },
    );
  };

  return (
    <Sidebar
      open={props.open}
      testID="library-group-sidebar"
      footer={
        <SidebarAction
          testID="group-sidebar-new"
          icon="plus"
          label={t("library.sidebar.newGroup")}
          disabled={props.readOnly}
          tooltip={props.readOnly ? tip(t("library.readOnlyCannotCreate")) : undefined}
          onPress={props.onNewGroup}
        />
      }
    >
      <View style={{ flex: 1, minHeight: 0, padding: SPACE[8], gap: SPACE[2] }}>
        <SidebarRow
          testID="group-item-all"
          icon="libraryBig"
          label={t("library.sidebar.all")}
          count={props.totalCount}
          active={props.selection.kind === "all"}
          onPress={() => props.onSelect({ kind: "all" })}
        />
        <SidebarRow
          testID="group-item-ungrouped"
          icon="folder"
          label={t("library.sidebar.ungrouped")}
          count={props.ungroupedCount}
          active={props.selection.kind === "ungrouped"}
          onPress={() => props.onSelect({ kind: "ungrouped" })}
        />
        <View style={{ height: SPACE[12] }} />
        <Scroll style={{ flex: 1 }}>
          <View ref={(r) => groupListMotion.containerRef(r)} style={{ gap: SPACE[2] }}>
            <Each of={props.groups} key={(g) => g.name}>
              {(g) => (
                <View style={groupListMotion.rowStyle(g().name)}>
                  <SidebarRow
                    label={g().name}
                    count={g().count}
                    active={props.selection.kind === "named" && props.selection.name === g().name}
                    onPress={() => props.onSelect({ kind: "named", name: g().name })}
                    onContextMenu={(e) => openGroupMenu(g().name, e.pagePosition.x, e.pagePosition.y)}
                  />
                </View>
              )}
            </Each>
          </View>
        </Scroll>
      </View>
    </Sidebar>
  );
}
