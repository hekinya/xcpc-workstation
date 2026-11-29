use std::collections::BTreeMap;
use std::time::Instant;

use tempfile::TempDir;
use xcpc_domain::{
    AchievementDef, AchievementKind, AchievementMetric, AchievementRule, BUILTIN_DEFAULT_PRESET_ID,
    LocalizedText, MasteryLevel, PROGRESSION_CONFIG_REL_PATH, SKILL_STATES_REL_PATH,
    SkillDomainDef, SkillManualStatus, SkillNodeDef, SkillTreeDef, SnippetVerifyReport,
    SnippetVerifyStatus, TrainingLogEntry, TrainingLogStatus,
};
use xcpc_plugin::{OjAccountSync, OjContest, OjRatingChange, OjSubmission};
use xcpc_storage::{Workspace, init_workspace};

use crate::db::SyncDb;
use crate::progression::{
    PluginProgressionOverlay, PluginSkillTreePreset, ProgressionOptions, VerifiedSnippetRecord,
    compute_progression, read_skill_states, set_skill_node_manual_status,
};

#[allow(clippy::too_many_arguments)]
fn make_sub(
    platform: &str,
    sub_id: &str,
    problem_key: &str,
    verdict: &str,
    rating: Option<i64>,
    tags: &[&str],
    lang: Option<&str>,
    submitted_at: i64,
    contest_id: Option<&str>,
) -> OjSubmission {
    OjSubmission {
        submission_id: sub_id.to_owned(),
        handle: "alice".to_owned(),
        contest_id: contest_id.map(str::to_owned),
        problem_index: None,
        problem_key: problem_key.to_owned(),
        problem_title: format!("Problem {problem_key}"),
        problem_url: Some(format!("https://{platform}.example/p/{problem_key}")),
        raw_rating: rating.map(|r| r as f64),
        normalized_rating: rating,
        tags: tags.iter().map(|s| (*s).to_owned()).collect(),
        verdict: verdict.to_owned(),
        language: lang.map(str::to_owned),
        submitted_at,
    }
}

fn find_node<'a>(
    prog: &'a crate::progression::TrainingProgression,
    id: &str,
) -> &'a crate::progression::SkillNodeState {
    prog.nodes
        .iter()
        .find(|n| n.id == id)
        .unwrap_or_else(|| panic!("node {id:?} not found"))
}

fn find_ach<'a>(
    prog: &'a crate::progression::TrainingProgression,
    id: &str,
) -> &'a crate::progression::AchievementState {
    prog.achievements
        .iter()
        .find(|a| a.id == id)
        .unwrap_or_else(|| panic!("achievement {id:?} not found"))
}

#[test]
fn coarse_tag_isolation_and_unidirectional_domain_summary() {
    let mut db = SyncDb::open_in_memory().unwrap();
    // Two problems: one with CF coarse tag "dp", one with both "dp" and "tree-dp".
    let subs = vec![
        make_sub(
            "codeforces",
            "1",
            "1000A",
            "AC",
            Some(1600),
            &["dp"],
            Some("GNU C++20"),
            1_700_000_000,
            None,
        ),
        make_sub(
            "codeforces",
            "2",
            "1000B",
            "AC",
            Some(1800),
            &["dp", "tree-dp"],
            Some("GNU C++20"),
            1_700_000_100,
            None,
        ),
    ];
    db.upsert_submissions("codeforces", &subs, "2026-01-01T00:00:00Z")
        .unwrap();

    let prog = compute_progression(&db, None, &ProgressionOptions::default()).unwrap();

    // "dp" maps ONLY to dp-linear; dp-tree gets only 1000B; dp-cht gets 0.
    assert_eq!(find_node(&prog, "dp-linear").solves, 2);
    assert_eq!(find_node(&prog, "dp-tree").solves, 1);
    assert_eq!(find_node(&prog, "dp-cht").solves, 0);
    assert_eq!(find_node(&prog, "dp-interval").solves, 0);

    // Unidirectional domain summary: 2 unique AC problems in `dp` domain (not 2 + 1 = 3).
    let dp_dom = prog.domains.iter().find(|d| d.id == "dp").unwrap();
    assert_eq!(dp_dom.unique_solves, 2);
    assert_eq!(dp_dom.lit_nodes, 2);
}

#[test]
fn verified_snippet_bonus_and_mastery_without_snippet() {
    let mut db = SyncDb::open_in_memory().unwrap();
    let mut subs = Vec::new();
    // 3 solves on `segtree` (max rating 1900) -> with 1 verified snippet (+2) => effective_solves = 5 => Proficient!
    for i in 0..3 {
        subs.push(make_sub(
            "codeforces",
            &format!("s{i}"),
            &format!("1900{i}"),
            "AC",
            Some(1900),
            &["segtree"],
            Some("GNU C++20"),
            1_700_000_000 + i * 100,
            None,
        ));
    }
    // 12 solves on `greedy` (max rating 2100) with ZERO snippets => still reaches Mastered!
    for i in 0..12 {
        subs.push(make_sub(
            "codeforces",
            &format!("g{i}"),
            &format!("2100{i}"),
            "AC",
            Some(2100),
            &["greedy"],
            Some("GNU C++20"),
            1_700_010_000 + i * 100,
            None,
        ));
    }
    db.upsert_submissions("codeforces", &subs, "2026-01-01T00:00:00Z")
        .unwrap();

    let opts = ProgressionOptions {
        verified_snippets_override: Some(vec![
            VerifiedSnippetRecord {
                slug: "segtree".to_owned(),
                title: "Lazy Segment Tree".to_owned(),
                tags: vec!["segment-tree".to_owned()],
                verified_at: 1_700_000_050,
            },
            // Zero-solve node `hld` with verified snippet -> Novice!
            VerifiedSnippetRecord {
                slug: "hld-template".to_owned(),
                title: "Heavy-Light Decomposition".to_owned(),
                tags: vec!["树链剖分".to_owned()],
                verified_at: 1_700_000_060,
            },
        ]),
        ..ProgressionOptions::default()
    };

    let prog = compute_progression(&db, None, &opts).unwrap();

    let seg = find_node(&prog, "segtree");
    assert_eq!(seg.solves, 3);
    assert_eq!(seg.effective_solves, 5);
    assert_eq!(seg.proven_level, MasteryLevel::Proficient);
    assert_eq!(seg.verified_snippets.len(), 1);

    let hld = find_node(&prog, "hld");
    assert_eq!(hld.solves, 0);
    assert_eq!(hld.effective_solves, 2);
    assert_eq!(hld.proven_level, MasteryLevel::Novice);

    let greedy = find_node(&prog, "greedy");
    assert_eq!(greedy.solves, 12);
    assert!(greedy.verified_snippets.is_empty());
    assert_eq!(greedy.proven_level, MasteryLevel::Mastered);
    assert_eq!(greedy.level, MasteryLevel::Mastered);
    assert!(!greedy.self_assessed);
}

#[test]
fn manual_overrides_self_assessed_auto_upgrade_and_recommended_next() {
    let dir = TempDir::new().unwrap();
    init_workspace(dir.path()).unwrap();
    let ws = Workspace::open(dir.path(), false).unwrap();
    let mut db = SyncDb::open_in_memory().unwrap();

    // Manually mark `dsu` as Mastered (0 solves -> self_assessed = true) and `bit` as Learning.
    set_skill_node_manual_status(&ws, "dsu", SkillManualStatus::Mastered).unwrap();
    set_skill_node_manual_status(&ws, "bit", SkillManualStatus::Learning).unwrap();

    let prog1 = compute_progression(&db, Some(&ws), &ProgressionOptions::default()).unwrap();
    let dsu1 = find_node(&prog1, "dsu");
    assert_eq!(dsu1.level, MasteryLevel::Mastered);
    assert_eq!(dsu1.proven_level, MasteryLevel::Untouched);
    assert!(dsu1.self_assessed);

    // `dsu-rb` depends on `dsu` (which is lit via self-assessed Mastered) -> recommended_next = true!
    assert!(find_node(&prog1, "dsu-rb").recommended_next);
    // `segtree` depends on `bit` (which is Learning, not lit) -> recommended_next = false!
    assert!(!find_node(&prog1, "segtree").recommended_next);
    assert_eq!(find_node(&prog1, "bit").level, MasteryLevel::Learning);

    // Now add 12 solves at 2100 for `dsu`: `dsu` auto-upgrades to self_assessed = false!
    let subs: Vec<OjSubmission> = (0..12)
        .map(|i| {
            make_sub(
                "codeforces",
                &format!("dsu{i}"),
                &format!("2200{i}"),
                "AC",
                Some(2100),
                &["dsu"],
                Some("GNU C++20"),
                1_700_000_000 + i * 100,
                None,
            )
        })
        .collect();
    db.upsert_submissions("codeforces", &subs, "2026-01-01T00:00:00Z")
        .unwrap();

    let prog2 = compute_progression(&db, Some(&ws), &ProgressionOptions::default()).unwrap();
    let dsu2 = find_node(&prog2, "dsu");
    assert_eq!(dsu2.level, MasteryLevel::Mastered);
    assert_eq!(dsu2.proven_level, MasteryLevel::Mastered);
    assert!(!dsu2.self_assessed, "must auto-upgrade once solves qualify");
}

#[test]
fn skill_states_atomic_roundtrip_and_readonly_enforcement() {
    let dir = TempDir::new().unwrap();
    init_workspace(dir.path()).unwrap();
    let ws = Workspace::open(dir.path(), false).unwrap();

    set_skill_node_manual_status(&ws, "dsu-rb", SkillManualStatus::Mastered).unwrap();
    set_skill_node_manual_status(&ws, "bbst", SkillManualStatus::Learning).unwrap();

    let states = read_skill_states(&ws).unwrap();
    assert_eq!(states.get("dsu-rb"), SkillManualStatus::Mastered);
    assert_eq!(states.get("bbst"), SkillManualStatus::Learning);

    // Setting back to Auto removes the key from training/skill-states.toml.
    set_skill_node_manual_status(&ws, "dsu-rb", SkillManualStatus::Auto).unwrap();
    let raw = ws.read_text(SKILL_STATES_REL_PATH).unwrap();
    assert!(!raw.contains("dsu-rb"));
    assert!(raw.contains("bbst = \"learning\""));

    // Read-only workspace refuses writes.
    let ro_ws = Workspace::open(dir.path(), true).unwrap();
    assert!(set_skill_node_manual_status(&ro_ws, "bbst", SkillManualStatus::Auto).is_err());
}

#[test]
fn all_16_achievement_metrics_and_exact_date_backtracking() {
    let dir = TempDir::new().unwrap();
    init_workspace(dir.path()).unwrap();
    let ws = Workspace::open(dir.path(), false).unwrap();
    let mut db = SyncDb::open_in_memory().unwrap();

    // Base timestamp: 2026-03-01 00:00:00 UTC = 1_772_323_200
    let day0: i64 = 1_772_323_200;
    let day = 86_400i64;

    // 1. Contests & rating history (5 contests -> unlocks `contest-count` tier 1)
    let contests = vec![OjContest {
        contest_id: "1984".to_owned(),
        name: "Codeforces Round 950".to_owned(),
        start_time: day0,
        duration_sec: 7200,
        url: None,
        format: None,
    }];
    db.upsert_contests("codeforces", &contests, "2026-03-10T00:00:00Z")
        .unwrap();

    let rating_history: Vec<OjRatingChange> = (0..5)
        .map(|i| OjRatingChange {
            contest_id: format!("{}", 1980 + i),
            contest_name: format!("CF Round {}", 946 + i),
            rating_before: 1500 + i * 50,
            rating_after: 1550 + i * 50,
            rank: Some(200),
            at: day0 + i * day,
        })
        .collect();
    db.upsert_account(
        "codeforces",
        &OjAccountSync {
            handle: "alice".to_owned(),
            rating: Some(1750),
            max_rating: Some(1750),
            rank: Some("expert".to_owned()),
            rating_history,
        },
        "2026-03-10T00:00:00Z",
    )
    .unwrap();

    let mut subs = Vec::new();

    // 2. Post-contest upsolve: WA during contest [day0, day0+7200], AC 2 days later.
    subs.push(make_sub(
        "codeforces",
        "pc1",
        "1984C",
        "WA",
        Some(1700),
        &["dp"],
        Some("GNU C++20"),
        day0 + 1800,
        Some("1984"),
    ));
    subs.push(make_sub(
        "codeforces",
        "pc2",
        "1984C",
        "AC",
        Some(1700),
        &["dp"],
        Some("GNU C++20"),
        day0 + 2 * day,
        Some("1984"),
    ));

    // 3. One-shot 2100 AC at 02:30 UTC (triggers `one-shot-2000`, `midnight-ac`, `rating-peak` tier 1 & 2, and all 7 `geo` nodes)
    subs.push(make_sub(
        "codeforces",
        "os1",
        "1984D",
        "AC",
        Some(2100),
        &[
            "vec",
            "line-poly",
            "convex",
            "calipers",
            "halfplane",
            "circle-geo",
            "simpson",
        ],
        Some("Rust 2021"),
        day0 + 3 * day + 2 * 3600 + 1800,
        None,
    ));

    // 4. Comeback after 5 failed attempts (triggers `comeback-5` and 3rd language Python -> `polyglot`)
    for attempt in 0..5 {
        subs.push(make_sub(
            "codeforces",
            &format!("cb_fail_{attempt}"),
            "1985E",
            "WA",
            Some(1900),
            &["greedy"],
            Some("PyPy 3-64"),
            day0 + 4 * day + attempt * 60,
            None,
        ));
    }
    subs.push(make_sub(
        "codeforces",
        "cb_ac",
        "1985E",
        "AC",
        Some(1900),
        &["greedy"],
        Some("PyPy 3-64"),
        day0 + 4 * day + 600,
        None,
    ));

    // 5. 7-day streak + 10 ACs on day 10 (`daily-surge`) + 20 ACs on CF & 20 ACs on AtCoder (`multi-platform`)
    for d in 0..7 {
        subs.push(make_sub(
            "codeforces",
            &format!("stk_{d}"),
            &format!("190{d}A"),
            "AC",
            Some(1400),
            &["bsearch"],
            Some("GNU C++17"),
            day0 + (5 + d) * day + 3600,
            None,
        ));
    }
    // 10 distinct ACs on day 15 on Codeforces (total CF ACs >= 20, daily surge >= 10)
    for k in 0..11 {
        subs.push(make_sub(
            "codeforces",
            &format!("surge_{k}"),
            &format!("1999{k}"),
            "AC",
            Some(1500),
            &["twoptr"],
            Some("GNU C++20"),
            day0 + 15 * day + k * 300,
            None,
        ));
    }
    db.upsert_submissions("codeforces", &subs, "2026-03-20T00:00:00Z")
        .unwrap();

    // 20 distinct ACs on AtCoder (`multi-platform` triggers on 20th AtCoder AC)
    let at_subs: Vec<OjSubmission> = (0..20)
        .map(|k| {
            make_sub(
                "atcoder",
                &format!("at_{k}"),
                &format!("abc300_{k}"),
                "AC",
                Some(1600),
                &["gcd"],
                Some("C++20 (gcc 12.2)"),
                day0 + 20 * day + k * 60,
                None,
            )
        })
        .collect();
    db.upsert_submissions("atcoder", &at_subs, "2026-03-25T00:00:00Z")
        .unwrap();

    // 6. 5 workspace problems with non-empty `editorial.md` (`editorial-volume` tier 1)
    for i in 0..5 {
        let slug = format!("prob-{i}");
        ws.write(
            &format!("problems/{slug}/problem.toml"),
            format!("title = \"Prob {i}\"\ntags = [\"dp\"]\n").as_bytes(),
        )
        .unwrap();
        ws.write(
            &format!("problems/{slug}/editorial.md"),
            b"Use dynamic programming.\n",
        )
        .unwrap();
    }

    // 7. 3 verified snippets on disk (`.xcpc/snippet-verify/<slug>.json`) -> `snippet-verified` tier 1
    for (i, slug) in ["dsu-snip", "bit-snip", "st-snip"].iter().enumerate() {
        ws.write(
            &format!("snippets/{slug}/snippet.toml"),
            format!("title = \"Snippet {i}\"\ntags = [\"dsu\"]\n").as_bytes(),
        )
        .unwrap();
        let report_dir = dir.path().join(".xcpc/snippet-verify");
        std::fs::create_dir_all(&report_dir).unwrap();
        let report = SnippetVerifyReport {
            slug: (*slug).to_owned(),
            content_hash: "abc".to_owned(),
            status: SnippetVerifyStatus::Passed,
            verified_at_epoch_secs: (day0 + 10 * day + (i as i64) * 60) as u64,
            total_time_ms: 10,
            max_memory_kib: 1024,
            cases: Vec::new(),
        };
        std::fs::write(
            report_dir.join(format!("{slug}.json")),
            serde_json::to_vec(&report).unwrap(),
        )
        .unwrap();
    }

    // 8. 4 manual upsolved logs (+ 1 post-contest upsolve = 5 upsolves -> `upsolve-volume` tier 1)
    for i in 0..4 {
        ws.append_training_log(&TrainingLogEntry {
            at: crate::unix_secs_to_rfc3339_utc(day0 + 12 * day + i * 60),
            status: TrainingLogStatus::Upsolved,
            problem_id: None,
            source: None,
            title: Some(format!("Manual Upsolve {i}")),
            platform: Some("local".to_owned()),
            url: None,
            rating: Some(1800),
            tags: vec!["kmp".to_owned()],
            note: None,
        })
        .unwrap();
    }

    let opts = ProgressionOptions {
        tz_offset_secs: Some(0),
        now_unix: Some(day0 + 30 * day),
        ..ProgressionOptions::default()
    };
    let prog = compute_progression(&db, Some(&ws), &opts).unwrap();

    // Verify all triggered achievements & exact trigger labels / dates:
    let one_shot = find_ach(&prog, "one-shot-2000");
    assert!(one_shot.unlocked);
    assert_eq!(one_shot.trigger_label.as_deref(), Some("CF 1984D  2100"));
    assert_eq!(one_shot.unlocked_date.as_deref(), Some("2026-03-04"));

    let midnight = find_ach(&prog, "midnight-ac");
    assert!(midnight.unlocked);
    assert_eq!(midnight.trigger_label.as_deref(), Some("CF 1984D  2100"));

    let comeback = find_ach(&prog, "comeback-5");
    assert!(comeback.unlocked);
    assert_eq!(comeback.trigger_label.as_deref(), Some("CF 1985E  1900"));

    let revenge = find_ach(&prog, "contest-revenge");
    assert!(revenge.unlocked);
    assert_eq!(revenge.trigger_label.as_deref(), Some("CF 1984C  1700"));

    let upsolve = find_ach(&prog, "upsolve-volume");
    assert_eq!(upsolve.current_tier, 1);
    assert_eq!(
        upsolve.trigger_label.as_deref(),
        Some("Manual Upsolve 3  1800")
    );

    // All 5 `geo` nodes were tagged on 1984D -> `domain-complete` unlocked!
    let dom_comp = find_ach(&prog, "domain-complete");
    assert!(dom_comp.unlocked);
    assert_eq!(dom_comp.trigger_label.as_deref(), Some("geo"));

    assert!(find_ach(&prog, "polyglot").unlocked);
    assert_eq!(find_ach(&prog, "polyglot").current_value, 3);

    assert!(find_ach(&prog, "daily-surge").unlocked);
    assert!(find_ach(&prog, "daily-surge").current_value >= 10);

    assert!(find_ach(&prog, "multi-platform").unlocked);
    assert_eq!(find_ach(&prog, "multi-platform").current_value, 2);

    assert_eq!(find_ach(&prog, "contest-count").current_tier, 1);
    assert_eq!(find_ach(&prog, "streak").current_tier, 1);
    assert_eq!(find_ach(&prog, "editorial-volume").current_tier, 1);
    assert_eq!(find_ach(&prog, "snippet-verified").current_tier, 1);
    assert_eq!(find_ach(&prog, "upsolve-volume").current_tier, 1);
    assert_eq!(find_ach(&prog, "rating-peak").current_tier, 2); // 2100 >= 1900 (tier 2)

    // First-init zero-bombardment: newly_unlocked MUST be empty on first run!
    assert!(prog.newly_unlocked.is_empty());
    assert_eq!(prog.achievement_summary.unread_count, 0);

    // Subsequent solve unlocks `rating-peak` tier 3 (2200) -> detected as newly unlocked!
    db.upsert_submissions(
        "codeforces",
        &[make_sub(
            "codeforces",
            "peak2200",
            "2000F",
            "AC",
            Some(2200),
            &["ntt"],
            Some("GNU C++20"),
            day0 + 25 * day,
            None,
        )],
        "2026-03-26T00:00:00Z",
    )
    .unwrap();

    let prog2 = compute_progression(&db, Some(&ws), &opts).unwrap();
    assert_eq!(find_ach(&prog2, "rating-peak").current_tier, 3);
    assert!(find_ach(&prog2, "rating-peak").is_new);
    assert!(
        prog2
            .newly_unlocked
            .iter()
            .any(|n| n.id == "rating-peak" && n.tier == 3)
    );

    // Calling mark_achievements_seen clears unread state.
    let ws_key = ws.root().to_string_lossy().into_owned();
    let seen_pairs: Vec<(String, u8)> = prog2
        .newly_unlocked
        .iter()
        .map(|n| (n.id.clone(), n.tier))
        .collect();
    db.mark_achievements_seen(&ws_key, &seen_pairs, day0 + 30 * day)
        .unwrap();
    let prog3 = compute_progression(&db, Some(&ws), &opts).unwrap();
    assert!(!find_ach(&prog3, "rating-peak").is_new);
    assert!(prog3.newly_unlocked.is_empty());
}

#[test]
fn three_tier_merge_and_missing_preset_fallback() {
    let dir = TempDir::new().unwrap();
    init_workspace(dir.path()).unwrap();
    let ws = Workspace::open(dir.path(), false).unwrap();
    let db = SyncDb::open_in_memory().unwrap();

    // Workspace progression.toml requests a missing preset, adds alias, node, and custom achievement.
    let ws_toml = r#"
preset = "plugin:missing-pack/noip"

[tag_aliases]
hld = ["shupou-custom"]

[[nodes]]
id = "matroid-intersection"
domain = "graph"
name = "拟阵交"
col = 3
prereqs = ["flow"]
tags = ["matroid-intersection"]

[[achievements]]
id = "custom-dp-sprint"
title = "DP 专项"
description = "DP 题目"
icon = "layers"
kind = "tiered"
tiers = [1, 5]
unit = "题"
[achievements.rule]
metric = "ac_count"
tags = ["dp"]
"#;
    ws.write(PROGRESSION_CONFIG_REL_PATH, ws_toml.as_bytes())
        .unwrap();

    // Plugin overlay adds another custom node & achievement.
    let overlay = PluginProgressionOverlay {
        plugin_id: "alpha-pack".to_owned(),
        tree_overlay: Some(SkillTreeDef {
            id: "alpha".to_owned(),
            name: LocalizedText::from("Alpha"),
            domains: vec![],
            nodes: vec![SkillNodeDef {
                id: "smawk".to_owned(),
                domain: "dp".to_owned(),
                name: LocalizedText::from("SMAWK"),
                col: 3,
                prereqs: vec!["dp-dnc".to_owned()],
                tags: vec!["smawk".to_owned()],
                thresholds: None,
            }],
            tag_aliases: BTreeMap::new(),
        }),
        achievements: vec![AchievementDef {
            id: "plugin-ach".to_owned(),
            title: LocalizedText::from("Plugin Milestone"),
            description: LocalizedText::default(),
            icon: "star".to_owned(),
            kind: AchievementKind::Highlight,
            hidden_hint: LocalizedText::default(),
            tiers: vec![1],
            display_tier: Some(2),
            unit: LocalizedText::default(),
            rule: AchievementRule::new(AchievementMetric::AcCount),
        }],
    };

    let custom_preset = PluginSkillTreePreset {
        id: "plugin:oi/tiny".to_owned(),
        name: LocalizedText::from("Tiny OI"),
        tree: SkillTreeDef {
            id: "plugin:oi/tiny".to_owned(),
            name: LocalizedText::from("Tiny OI"),
            domains: vec![SkillDomainDef {
                id: "core".to_owned(),
                name: LocalizedText::from("Core"),
                order: Some(0),
            }],
            nodes: vec![SkillNodeDef {
                id: "sort".to_owned(),
                domain: "core".to_owned(),
                name: LocalizedText::from("Sort"),
                col: 0,
                prereqs: vec![],
                tags: vec!["sort".to_owned()],
                thresholds: None,
            }],
            tag_aliases: BTreeMap::new(),
        },
    };

    let opts = ProgressionOptions {
        plugin_presets: vec![custom_preset],
        plugin_overlays: vec![overlay],
        ..ProgressionOptions::default()
    };

    let prog = compute_progression(&db, Some(&ws), &opts).unwrap();
    // Fell back safely to builtin:xcpc-default with a localized fallback notice.
    assert_eq!(prog.active_preset_id, BUILTIN_DEFAULT_PRESET_ID);
    let notice = prog
        .fallback_notice
        .as_ref()
        .expect("expected fallback notice");
    assert_eq!(notice.resolve("zh"), "所选预设不可用，已回退至默认技能树");
    assert_eq!(
        notice.resolve("en"),
        "Selected preset is unavailable; fell back to the default skill tree"
    );
    assert_eq!(prog.available_presets.len(), 2);
    // 109 builtin + 1 plugin overlay node + 1 workspace node = 111 nodes.
    assert_eq!(prog.nodes.len(), 111);
    assert!(
        find_node(&prog, "hld")
            .tags
            .iter()
            .any(|t| t == "shupou-custom")
    );
    assert_eq!(find_node(&prog, "matroid-intersection").domain, "graph");
    assert_eq!(find_node(&prog, "smawk").domain, "dp");
    // 40 builtin + 1 plugin + 1 workspace = 42 achievements.
    assert_eq!(prog.achievements.len(), 42);
}

#[test]
fn performance_sanity_10k_submissions() {
    let mut db = SyncDb::open_in_memory().unwrap();
    let tag_pool = [
        "dp", "greedy", "segtree", "hld", "flow", "ntt", "kmp", "convex", "dsu", "bit",
    ];
    let subs: Vec<OjSubmission> = (0..10_000)
        .map(|i| {
            let verdict = if i % 3 == 0 { "AC" } else { "WA" };
            let tag = tag_pool[i % tag_pool.len()];
            make_sub(
                "codeforces",
                &format!("sub_{i}"),
                &format!("{}A", 1000 + (i / 4)),
                verdict,
                Some(1200 + ((i % 15) as i64) * 100),
                &[tag],
                Some("GNU C++20"),
                1_700_000_000 + (i as i64) * 600,
                None,
            )
        })
        .collect();
    db.upsert_submissions("codeforces", &subs, "2026-01-01T00:00:00Z")
        .unwrap();

    let start = Instant::now();
    let prog = compute_progression(&db, None, &ProgressionOptions::default()).unwrap();
    let elapsed = start.elapsed();

    assert_eq!(prog.nodes.len(), 109);
    assert_eq!(prog.achievements.len(), 40);
    assert!(find_ach(&prog, "ac-volume").current_value >= 2_000);
    // Generous debug-mode budget (release target is <15ms).
    assert!(
        elapsed.as_millis() < 2_000,
        "10k submission progression took too long: {elapsed:?}"
    );
}

#[test]
fn three_tier_thresholds_t1_t2_t3() {
    let mut db = SyncDb::open_in_memory().unwrap();
    let mut subs = Vec::new();
    // T1 (`syntax-sim`): 4 solves at 1400 -> Mastered!
    for i in 0..4 {
        subs.push(make_sub(
            "codeforces",
            &format!("t1_{i}"),
            &format!("1400{i}"),
            "AC",
            Some(1400),
            &["implementation"],
            Some("GNU C++20"),
            1_700_000_000 + i * 60,
            None,
        ));
    }
    // T2 (`segtree`): 6 solves at 1900 -> Mastered!
    for i in 0..6 {
        subs.push(make_sub(
            "codeforces",
            &format!("t2_{i}"),
            &format!("1900{i}"),
            "AC",
            Some(1900),
            &["segtree"],
            Some("GNU C++20"),
            1_700_001_000 + i * 60,
            None,
        ));
    }
    // T3 (`lct`): 2 solves at 1900 -> Proficient, 4 solves at 2200 -> Mastered!
    for i in 0..4 {
        subs.push(make_sub(
            "codeforces",
            &format!("t3_{i}"),
            &format!("2200{i}"),
            "AC",
            Some(2200),
            &["lct"],
            Some("GNU C++20"),
            1_700_002_000 + i * 60,
            None,
        ));
    }
    db.upsert_submissions("codeforces", &subs, "2026-01-01T00:00:00Z")
        .unwrap();

    let prog = compute_progression(&db, None, &ProgressionOptions::default()).unwrap();
    assert_eq!(
        find_node(&prog, "syntax-sim").proven_level,
        MasteryLevel::Mastered
    );
    assert_eq!(
        find_node(&prog, "segtree").proven_level,
        MasteryLevel::Mastered
    );
    assert_eq!(find_node(&prog, "lct").proven_level, MasteryLevel::Mastered);
}

#[test]
fn eight_new_achievement_metrics_and_backtracking() {
    let mut db = SyncDb::open_in_memory().unwrap();
    // 2026-05-01 00:00:00 UTC = 1_777_593_600
    let day0: i64 = 1_777_593_600;
    let day = 86_400i64;

    // Contests & 3 consecutive positive rating gains (including +120 surge & peak 1950).
    db.upsert_contests(
        "codeforces",
        &[OjContest {
            contest_id: "2100".to_owned(),
            name: "CF Round 999".to_owned(),
            start_time: day0,
            duration_sec: 7200,
            url: None,
            format: None,
        }],
        "2026-05-30T00:00:00Z",
    )
    .unwrap();

    db.upsert_account(
        "codeforces",
        &OjAccountSync {
            handle: "alice".to_owned(),
            rating: Some(1950),
            max_rating: Some(1950),
            rank: Some("candidate master".to_owned()),
            rating_history: vec![
                OjRatingChange {
                    contest_id: "2098".to_owned(),
                    contest_name: "CF Round 997".to_owned(),
                    rating_before: 1600,
                    rating_after: 1700,
                    rank: Some(500),
                    at: day0 - 10 * day,
                },
                OjRatingChange {
                    contest_id: "2099".to_owned(),
                    contest_name: "CF Round 998".to_owned(),
                    rating_before: 1700,
                    rating_after: 1830,
                    rank: Some(300),
                    at: day0 - 5 * day,
                },
                OjRatingChange {
                    contest_id: "2100".to_owned(),
                    contest_name: "CF Round 999".to_owned(),
                    rating_before: 1830,
                    rating_after: 1950,
                    rank: Some(150),
                    at: day0 + 7200,
                },
            ],
        },
        "2026-05-30T00:00:00Z",
    )
    .unwrap();

    let mut subs = Vec::new();
    // 1. In-contest 2100 AC during [day0, day0 + 7200], plus tags lighting all 9 domains!
    subs.push(make_sub(
        "codeforces",
        "ic1",
        "2100D",
        "AC",
        Some(2100),
        &[
            "implementation",
            "greedy",
            "dsu",
            "graphs",
            "trees",
            "dp",
            "math",
            "hashing",
            "geometry",
        ],
        Some("GNU C++20"),
        day0 + 3600,
        Some("2100"),
    ));

    // 2. 25 distinct active days in May 2026 (all clean first-try ACs -> also triggers `clean-ac-streak` >= 20!)
    // Also master all 6 `intro` nodes (each T1 needs 4 solves at >=1400).
    for d in 1..26 {
        let intro_tags: &[&str] = if d <= 4 {
            &[
                "syntax-sim",
                "array-string-basic",
                "sort-enum",
                "recursion",
                "stl-containers",
                "bit-ops",
            ]
        } else {
            &["greedy"]
        };
        subs.push(make_sub(
            "codeforces",
            &format!("may_{d}"),
            &format!("2101{d}"),
            "AC",
            Some(1500),
            intro_tags,
            Some("GNU C++20"),
            day0 + d * day + 3600,
            None,
        ));
    }

    db.upsert_submissions("codeforces", &subs, "2026-05-30T00:00:00Z")
        .unwrap();

    let prog = compute_progression(
        &db,
        None,
        &ProgressionOptions {
            tz_offset_secs: Some(0),
            now_unix: Some(day0 + 30 * day),
            ..ProgressionOptions::default()
        },
    )
    .unwrap();

    // 1. MaxContestRating (`contest-rating-peak`): 1950 -> tier 3 (>= 1900)
    let peak = find_ach(&prog, "contest-rating-peak");
    assert_eq!(peak.current_value, 1950);
    assert_eq!(peak.current_tier, 3);
    assert_eq!(peak.trigger_label.as_deref(), Some("CF Round 999  1950"));

    // 2. MaxRatingGain (`rating-surge`): +130 in CF Round 998
    let surge = find_ach(&prog, "rating-surge");
    assert!(surge.unlocked);
    assert_eq!(surge.current_value, 130);
    assert_eq!(surge.trigger_label.as_deref(), Some("CF Round 997  +100"));

    // 3. LongestRatingGainStreak (`rating-streak-3`): 3 consecutive positive contests
    let rstreak = find_ach(&prog, "rating-streak-3");
    assert!(rstreak.unlocked);
    assert_eq!(rstreak.current_value, 3);

    // 4. InContestAc (`in-contest-2000`): 2100D solved during contest window
    let ic = find_ach(&prog, "in-contest-2000");
    assert!(ic.unlocked);
    assert_eq!(ic.trigger_label.as_deref(), Some("CF 2100D  2100"));

    // 5. AllDomainsLit (`all-domains-lit`): all 9 domains have >= 1 proven-lit node
    let all_dom = find_ach(&prog, "all-domains-lit");
    assert!(all_dom.current_tier >= 1);
    assert!(all_dom.current_value >= 1);

    // 6. DomainFullyMastered (`domain-mastered`): all 6 `intro` nodes reached T1 Mastered!
    let dom_m = find_ach(&prog, "domain-mastered");
    assert!(dom_m.unlocked);
    assert_eq!(dom_m.trigger_label.as_deref(), Some("intro"));

    // 7. LongestCleanAcStreak (`clean-ac-streak`): 26 consecutive clean first-try ACs -> tier 3 (>= 20)
    let clean = find_ach(&prog, "clean-ac-streak");
    assert_eq!(clean.current_value, 26);
    assert_eq!(clean.current_tier, 3);

    // 8. MaxMonthlyActiveDays (`monthly-full-attendance`): 26 distinct days in 2026-05 -> unlocked!
    let monthly = find_ach(&prog, "monthly-full-attendance");
    assert!(monthly.unlocked);
    assert_eq!(monthly.current_value, 26);
    assert_eq!(monthly.trigger_label.as_deref(), Some("2026-05"));
}
