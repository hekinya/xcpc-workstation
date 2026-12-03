// Minimal headless test harness for Directory table layout, copy-only entries, and inline detail expansion.

import { mount, Scroll, View } from "nsh";
import { languagePref } from "./i18n";
import { NavTableSection, NavTile } from "./info/NavView";
import type { NavCategoryGroup, NavEntry } from "./info/types";
import { SPACE } from "./tokens";

languagePref.set("zh-CN");

const copyOnlyRow: NavEntry = {
  id: "qq-group",
  category: "groups",
  category_label: { zh: "交流群", en: "Groups" },
  title: "区域赛选手交流群",
  url: null,
  description: "",
  tags: ["icpc", "community"],
  sort_order: 0,
  is_pinned: false,
  is_custom: false,
  copy_value: "123456789",
  copy_label: { zh: "群号", en: "Group ID" },
  meta: { zh: "ICPC 社区", en: "ICPC Community" },
  note: { zh: "备注学校+ID", en: "Include school + handle" },
  detail: {
    zh: "赛前通知、补题讨论与赛后题解汇总均在此发布。",
    en: "Pre-contest notices, upsolving discussions, and editorial links.",
  },
};

const longNoteRow: NavEntry = {
  id: "long-note",
  category: "groups",
  category_label: { zh: "交流群", en: "Groups" },
  title: "省赛交流群",
  url: "https://example.com/group",
  description: "",
  tags: [],
  sort_order: 1,
  is_pinned: false,
  is_custom: false,
  copy_value: "987654321",
  meta: { zh: "省赛组委会", en: "Committee" },
  note: {
    zh: "入群请备注学校、姓名与队伍名称，管理员会在比赛前一周统一审核，审核通过后再发放热身赛账号与正式赛座位表，请耐心等待。",
    en: "Include school, name and team; admins review requests a week before the contest, then send warm-up accounts and seat maps.",
  },
};

const tableGroup: NavCategoryGroup = {
  id: "groups",
  label: { zh: "交流群", en: "Groups" },
  order: 1,
  layout: "table",
  column_labels: {
    copy: { zh: "群号", en: "Group ID" },
    meta: { zh: "主办方", en: "Organizer" },
    note: { zh: "入群备注", en: "Join Note" },
  },
  entries: [copyOnlyRow, longNoteRow],
};

const gridEntry: NavEntry = {
  id: "mirror-tile",
  category: "mirrors",
  category_label: { zh: "镜像", en: "Mirrors" },
  title: "QOJ 镜像入口",
  url: "https://qoj.ac",
  description: { zh: "国内高速镜像与题库入口", en: "Fast mirror & archive" },
  tags: ["qoj"],
  sort_order: 0,
  is_pinned: false,
  is_custom: false,
  copy_value: "qoj-2026",
  copy_label: { zh: "邀请码", en: "Invite" },
  detail: { zh: "注册时填写邀请码即可免审核通过。", en: "Enter invite code during sign-up." },
};

const noop = () => {};

export default function InfoNavTestHarness() {
  return (
    <View style={{ flex: 1 }} class="bg-card">
      <Scroll style={{ flex: 1, padding: SPACE[16] }}>
        <View style={{ gap: SPACE[16] }}>
          <NavTableSection
            group={tableGroup}
            onTogglePin={noop}
            onEdit={noop}
            onDelete={noop}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: SPACE[8] }}>
            <NavTile
              entry={gridEntry}
              width={280}
              sourceName={null}
              onTogglePin={noop}
              onEdit={noop}
              onDelete={noop}
            />
          </View>
        </View>
      </Scroll>
    </View>
  );
}

mount(InfoNavTestHarness);
