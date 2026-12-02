// Minimal headless test harness for Phase 9B StandingsTable (one `#` column, 「打星」 tag,
// medal cutoff lines, official-only, tries/min cells) and reactive `<If>` VP session transition.

import { mount, signal, Text, View } from "nsh";
import { languagePref } from "./i18n";
import { StandingsTable } from "./info/StandingsTable";
import type { BoardStandings } from "./info/types";
import { Btn } from "./kit";
import { SPACE, TYPE } from "./tokens";

languagePref.set("zh-CN");

const sampleStandings: BoardStandings = {
  contest_id: "icpc-nanjing-2025",
  title: "ICPC Nanjing 2025",
  cutoff_seconds: 18000,
  duration_seconds: 18000,
  frozen_seconds: 3600,
  is_frozen: false,
  rule_set: "original",
  total_teams: 3,
  official_teams: 2,
  unofficial_teams: 1,
  organization_count: 2,
  rows: [
    {
      rank: 1,
      official_rank: 1,
      school_rank: 1,
      is_unofficial: false,
      team_id: "t1",
      team_name: "Alpha Official",
      organization: "Tsinghua University",
      is_virtual: false,
      solved: 2,
      penalty_minutes: 123,
      last_ac_seconds: 6840,
      medal: "gold",
      cells: [
        { problem_index: 0, status: "first_blood", attempts: 1, pending_attempts: 0, ac_time_seconds: 540, ac_time_minutes: 9, is_first_blood: true },
        { problem_index: 1, status: "accepted", attempts: 2, pending_attempts: 0, ac_time_seconds: 6840, ac_time_minutes: 114, is_first_blood: false },
      ],
    },
    {
      rank: 2,
      official_rank: null,
      school_rank: null,
      is_unofficial: true,
      team_id: "t2",
      team_name: "Star Observer",
      organization: "Guest Lab",
      is_virtual: false,
      solved: 1,
      penalty_minutes: 45,
      last_ac_seconds: 2700,
      medal: null,
      cells: [
        { problem_index: 0, status: "accepted", attempts: 1, pending_attempts: 0, ac_time_seconds: 2700, ac_time_minutes: 45, is_first_blood: false },
        { problem_index: 1, status: "attempted", attempts: 2, pending_attempts: 0, is_first_blood: false },
      ],
    },
    {
      rank: 3,
      official_rank: 2,
      school_rank: null,
      is_unofficial: false,
      team_id: "t3",
      team_name: "Beta Official",
      organization: "Tsinghua University",
      is_virtual: false,
      solved: 1,
      penalty_minutes: 60,
      last_ac_seconds: 3600,
      medal: "silver",
      cells: [
        { problem_index: 0, status: "accepted", attempts: 1, pending_attempts: 0, ac_time_seconds: 3600, ac_time_minutes: 60, is_first_blood: false },
        { problem_index: 1, status: "frozen", attempts: 0, pending_attempts: 1, is_first_blood: false },
      ],
    },
  ],
  problem_stats: [
    { problem_index: 0, label: "A", solved_count: 3, attempted_teams: 3, total_submissions: 3, solve_rate: 1 },
    { problem_index: 1, label: "B", solved_count: 1, attempted_teams: 3, total_submissions: 5, solve_rate: 0.33 },
  ],
  medal_lines: { gold: { medal: "gold", cutoff_rank: 1, solved: 2, penalty_minutes: 123 } },
};

export default function InfoBoardTestHarness() {
  const activeVp = signal<string | null>(null);
  const officialOnly = signal(false);
  const teamQuery = signal("");
  const pickedTeam = signal<string | null>(null);

  return (
    <If
      when={Boolean(activeVp())}
      else={
        <View style={{ flex: 1, minHeight: 0, flexDirection: "column" }} class="bg-card" testID="harness-board-root">
          <View style={{ flexDirection: "row", gap: SPACE[8], padding: SPACE[8] }}>
            <Btn
              testID="harness-start-vp"
              size="sm"
              variant="primary"
              label="开始 VP"
              onPress={() => activeVp.set("vp-session-1")}
            />
            <Btn
              testID="harness-toggle-official"
              size="sm"
              variant="outline"
              label="仅正式参赛"
              onPress={() => officialOnly.set(!officialOnly())}
            />
          </View>
          <StandingsTable
            standings={sampleStandings}
            officialOnly={officialOnly()}
            onOfficialOnlyChange={(v) => officialOnly.set(v)}
            teamQuery={teamQuery()}
            onTeamQueryChange={(v) => teamQuery.set(v)}
            selectedTeamId={pickedTeam()}
            onSelectTeam={(row) => pickedTeam.set(row.team_id)}
          />
          <Text style={TYPE.caption} class="text-foreground">
            {`Picked: ${pickedTeam() ?? ""}`}
          </Text>
        </View>
      }
    >
      <View style={{ flex: 1, padding: SPACE[16], gap: SPACE[8] }} class="bg-card" testID="harness-vp-mounted">
        <Text style={TYPE.body} class="text-foreground">
          {`VP Active: ${activeVp()}`}
        </Text>
        <Btn
          testID="harness-vp-back"
          size="sm"
          variant="outline"
          label="返回"
          onPress={() => activeVp.set(null)}
        />
      </View>
    </If>
  );
}

mount(InfoBoardTestHarness);
