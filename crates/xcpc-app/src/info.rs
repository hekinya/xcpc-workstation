//! Phase 9A desktop/application bridge for the Info Hub (`<dataDir>/info.db`).
//!
//! Aggregates native RSS/Atom/JSON/OPML/Nav sources, Tier-2 declarative feed descriptors,
//! and Tier-3 `info_source` plugins (`[[nav_packs]]`, `[[declarative_feeds]]`,
//! `[[info_feeds]]`, `nav_dynamic = true`) behind serde-serializable facade methods on [`State`].

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;
use std::str::FromStr;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use xcpc_domain::{TrainingLogEntry, TrainingLogStatus};
use xcpc_info::{
    BoardContestData, BoardContestMeta, BoardContestQuery, BoardMedalConfig, BoardRuleSet,
    BoardRun, BoardRunStatus, BoardTeam, ContentFormat, CustomNavInput, CustomNavPatch,
    DB_FILENAME, DEFAULT_BOARD_DURATION_SECONDS, DEFAULT_BOARD_FROZEN_SECONDS,
    DEFAULT_BOARD_PENALTY_MINUTES, DEFAULT_TTL_SECONDS, DeclarativeExtractSpec,
    DeclarativeFeedSpec, DeclarativeMode, FeedItemInput, FeedQuery, FetchOptions, FetchOutcome,
    Fetcher, HttpFetcher, InfoError, InfoService, InfoSource, LocalizedText as InfoLocalizedText,
    MAX_BOARD_BYTES, MAX_SYNC_CONCURRENCY, MAX_VP_OJ_BINDINGS, NavCategoryInput,
    NavColumnLabels as InfoNavColumnLabels, NavEntryInput, NavLayout, NavPayloadInput, NavQuery,
    SourceKind, StandingsOptions, SyncResult, SyncStatus, VpOjBinding, VpRunInput,
    compute_standings, default_problem_label, fetch_clics_contest_remote,
    fetch_xcpcio_contest_remote, parse_declarative_descriptor, parse_srk_bytes, team_timeline,
};
use xcpc_plugin::{
    CredentialStore, DeclarativeFeedMode as PluginDeclarativeMode, HostContext, HttpClient,
    InfoFeedFetchContext, InfoFeedItemInput, InfoNavFetchResult, InstalledPlugin,
    NavColumnLabels as PluginNavColumnLabels, NavPackDocument, OjContext, OjPluginClient,
    PluginBoardContestContext, PluginBoardContestData, PluginBoardIndexContext,
    PluginBoardIndexEntry, PluginBoardMedals, PluginCapability, PluginManager, SandboxLimits,
    SystemKeyringStore, UreqHttpClient, load_info_pack_from_dir,
};
use xcpc_storage::Workspace;
use xcpc_sync::now_rfc3339_utc;

use crate::state::State;
use crate::types::{ActionResult, JsonReportResultJs};

fn ok_json<T: Serialize>(value: &T) -> JsonReportResultJs {
    match serde_json::to_string(value) {
        Ok(report_json) => JsonReportResultJs {
            ok: true,
            report_json: Some(report_json),
            markdown: None,
            error: None,
            code: None,
        },
        Err(e) => err_json("serialize", e.to_string()),
    }
}

fn err_json(code: impl Into<String>, message: impl Into<String>) -> JsonReportResultJs {
    JsonReportResultJs {
        ok: false,
        report_json: None,
        markdown: None,
        error: Some(message.into()),
        code: Some(code.into()),
    }
}

fn info_err_code(err: &InfoError) -> &'static str {
    match err {
        InfoError::NotFound(_) => "not_found",
        InfoError::InvalidUrl(_) => "invalid_url",
        InfoError::InvalidSource(_) => "invalid_source",
        InfoError::PayloadTooLarge { .. } => "payload_too_large",
        InfoError::Http(_) => "http",
        InfoError::Xml(_) => "xml",
        InfoError::Validation(_) => "validation",
        InfoError::Parse(_) => "parse",
        InfoError::Db(_) => "db",
        InfoError::Io(_) => "io",
        InfoError::Json(_) => "json",
        InfoError::Toml(_) => "toml",
    }
}

fn now_unix_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn convert_localized(lt: &xcpc_domain::LocalizedText) -> InfoLocalizedText {
    match lt {
        xcpc_domain::LocalizedText::Plain(s) => InfoLocalizedText::Plain(s.clone()),
        xcpc_domain::LocalizedText::Map(map) => InfoLocalizedText::Map {
            zh: map.get("zh").cloned(),
            en: map.get("en").cloned(),
        },
    }
}

fn default_localized_name(lt: &xcpc_domain::LocalizedText, fallback: &str) -> InfoLocalizedText {
    if lt.resolve("zh").trim().is_empty() {
        InfoLocalizedText::Plain(fallback.to_owned())
    } else {
        convert_localized(lt)
    }
}

fn convert_column_labels(labels: Option<&PluginNavColumnLabels>) -> Option<InfoNavColumnLabels> {
    let l = labels?;
    let converted = InfoNavColumnLabels {
        copy: l.copy.as_ref().map(convert_localized),
        meta: l.meta.as_ref().map(convert_localized),
        note: l.note.as_ref().map(convert_localized),
    };
    (!converted.is_empty()).then_some(converted)
}

fn parse_nav_layout(raw: Option<&str>) -> NavLayout {
    raw.and_then(|s| NavLayout::from_str(s).ok())
        .unwrap_or_default()
}

fn nav_pack_to_payload(doc: &NavPackDocument, root: &Path) -> NavPayloadInput {
    let categories = doc
        .categories
        .iter()
        .map(|c| NavCategoryInput {
            id: c.id.clone(),
            name: convert_localized(&c.name),
            order: c.order,
            layout: parse_nav_layout(c.layout.as_deref()),
            column_labels: convert_column_labels(c.column_labels.as_ref()),
        })
        .collect();
    let entries = doc
        .entries
        .iter()
        .map(|e| NavEntryInput {
            id: e.id.clone(),
            category: e.category.clone(),
            title: e.title.clone(),
            url: e.url.clone(),
            description: convert_localized(&e.description),
            tags: e.tags.clone(),
            sort_order: None,
            copy_value: e.copy_value.clone(),
            copy_label: e.copy_label.as_ref().map(convert_localized),
            meta: e.meta.as_ref().map(convert_localized),
            note: e.note.as_ref().map(convert_localized),
            detail: e.detail.as_ref().map(convert_localized),
            icon: e
                .icon
                .as_deref()
                .and_then(|icon| bundled_or_remote_icon(root, icon)),
        })
        .collect();
    NavPayloadInput {
        categories,
        entries,
    }
}

/// Bundled icons are embedded as `data:` URIs at ingest (the UI never reads plugin files);
/// `https://` icons are kept as URLs for the favicon cache to fetch.
fn bundled_or_remote_icon(root: &Path, icon: &str) -> Option<String> {
    let icon = icon.trim();
    if icon.starts_with("https://") {
        return Some(icon.to_owned());
    }
    xcpc_info::load_bundled_icon(root, icon)
        .ok()
        .map(|data| data.to_data_uri())
}

/// Script-provided icons may only point at `https://` images.
fn remote_icon(icon: &str) -> Option<String> {
    let icon = icon.trim();
    icon.starts_with("https://").then(|| icon.to_owned())
}

fn dynamic_nav_to_payload(res: &InfoNavFetchResult) -> NavPayloadInput {
    let categories = res
        .categories
        .iter()
        .map(|c| NavCategoryInput {
            id: c.id.clone(),
            name: convert_localized(&c.name),
            order: c.order,
            layout: parse_nav_layout(c.layout.as_deref()),
            column_labels: convert_column_labels(c.column_labels.as_ref()),
        })
        .collect();
    let entries = res
        .entries
        .iter()
        .map(|e| NavEntryInput {
            id: e.id.clone(),
            category: e.category.clone(),
            title: e.title.clone(),
            url: e.url.clone(),
            description: convert_localized(&e.description),
            tags: e.tags.clone(),
            sort_order: None,
            copy_value: e.copy_value.clone(),
            copy_label: e.copy_label.as_ref().map(convert_localized),
            meta: e.meta.as_ref().map(convert_localized),
            note: e.note.as_ref().map(convert_localized),
            detail: e.detail.as_ref().map(convert_localized),
            icon: e.icon.as_deref().and_then(remote_icon),
        })
        .collect();
    NavPayloadInput {
        categories,
        entries,
    }
}

fn plugin_feed_item_to_input(item: &InfoFeedItemInput) -> FeedItemInput {
    let content_format = match item.content_format.as_deref() {
        Some("markdown") | Some("md") => ContentFormat::Markdown,
        Some("text") | Some("plain") => ContentFormat::Text,
        _ => ContentFormat::Html,
    };
    FeedItemInput {
        id: Some(item.id.clone()),
        title: item.title.clone(),
        url: item.url.clone(),
        author: item.author.clone(),
        published_at: item.published_at,
        summary: item.summary.clone(),
        content: item.content.clone(),
        content_format,
        tags: item.tags.clone(),
    }
}

/// Auto-detects or parses a native remote board source kind (`xcpcio` | `clics` | `srk`).
pub fn resolve_board_source_kind(url: &str, kind: Option<&str>) -> Result<SourceKind, InfoError> {
    if let Some(raw) = kind.map(str::trim).filter(|s| !s.is_empty()) {
        return match raw.to_ascii_lowercase().as_str() {
            "xcpcio" | "xcpcio_board" => Ok(SourceKind::XcpcioBoard),
            "clics" | "clics_board" => Ok(SourceKind::ClicsBoard),
            "srk" | "srk_board" | "rankland" => Ok(SourceKind::SrkBoard),
            other => Err(InfoError::InvalidSource(format!(
                "unknown board source kind '{other}' (expected xcpcio|clics|srk)"
            ))),
        };
    }
    let lower = url.trim().to_ascii_lowercase();
    let path_part = lower.split('?').next().unwrap_or(&lower);
    if path_part.ends_with(".srk.json") || path_part.ends_with(".srk") {
        Ok(SourceKind::SrkBoard)
    } else if path_part.contains("/api/v4") || path_part.ends_with("/contests") {
        Ok(SourceKind::ClicsBoard)
    } else {
        Ok(SourceKind::XcpcioBoard)
    }
}

fn plugin_board_index_entry_to_meta(
    source_id: &str,
    entry: &PluginBoardIndexEntry,
) -> BoardContestMeta {
    let id = if entry.id.contains("::") {
        entry.id.clone()
    } else {
        format!("{source_id}::{}", entry.id)
    };
    let mut extra = BTreeMap::new();
    if let Some(ref proto) = entry.protocol {
        extra.insert("protocol".to_owned(), Value::String(proto.clone()));
    }
    if let Some(ref url) = entry.url {
        extra.insert("url".to_owned(), Value::String(url.clone()));
    }
    if !entry.tags.is_empty() {
        extra.insert(
            "tags".to_owned(),
            Value::Array(entry.tags.iter().cloned().map(Value::String).collect()),
        );
    }
    let mut meta = BoardContestMeta {
        id,
        source_id: source_id.to_owned(),
        title: entry.title.clone(),
        year: entry.year,
        category: entry.category.clone(),
        start_time: entry.start_time,
        duration_seconds: entry
            .duration_seconds
            .unwrap_or(DEFAULT_BOARD_DURATION_SECONDS),
        frozen_seconds: entry.frozen_seconds.unwrap_or(DEFAULT_BOARD_FROZEN_SECONDS),
        problem_count: entry.problem_count.unwrap_or(0),
        problem_labels: Vec::new(),
        penalty_minutes: DEFAULT_BOARD_PENALTY_MINUTES,
        medals: None,
        groups: BTreeMap::new(),
        data_url: entry.data_url.clone(),
        extra,
    };
    meta.ensure_problem_labels();
    meta
}

fn convert_plugin_board_medals(medals: &PluginBoardMedals) -> Option<BoardMedalConfig> {
    if medals.gold.is_some() || medals.silver.is_some() || medals.bronze.is_some() {
        return Some(BoardMedalConfig::Count {
            gold: medals.gold.unwrap_or(0) as usize,
            silver: medals.silver.unwrap_or(0) as usize,
            bronze: medals.bronze.unwrap_or(0) as usize,
        });
    }
    if medals.gold_ratio.is_some() || medals.silver_ratio.is_some() || medals.bronze_ratio.is_some()
    {
        return Some(BoardMedalConfig::Ratio {
            gold: medals.gold_ratio.unwrap_or(0.0),
            silver: medals.silver_ratio.unwrap_or(0.0),
            bronze: medals.bronze_ratio.unwrap_or(0.0),
        });
    }
    None
}

fn plugin_board_contest_to_data(
    source_id: &str,
    contest_id: &str,
    existing_meta: Option<&BoardContestMeta>,
    raw: &PluginBoardContestData,
) -> BoardContestData {
    let mut groups = BTreeMap::new();
    for g in &raw.meta.groups {
        groups.insert(g.id.clone(), g.name.clone());
    }
    let mut extra = existing_meta.map(|m| m.extra.clone()).unwrap_or_default();
    if let Some(ref url) = raw.meta.url {
        extra.insert("url".to_owned(), Value::String(url.clone()));
    }
    let mut meta = BoardContestMeta {
        id: contest_id.to_owned(),
        source_id: source_id.to_owned(),
        title: raw.meta.title.clone(),
        year: raw.meta.year.or_else(|| existing_meta.and_then(|m| m.year)),
        category: raw
            .meta
            .category
            .clone()
            .or_else(|| existing_meta.and_then(|m| m.category.clone())),
        start_time: raw
            .meta
            .start_time
            .or_else(|| existing_meta.and_then(|m| m.start_time)),
        duration_seconds: raw.meta.duration_seconds,
        frozen_seconds: raw.meta.frozen_seconds,
        problem_count: raw.meta.problem_count,
        problem_labels: raw.meta.problem_labels.clone(),
        penalty_minutes: u64::from(raw.meta.penalty_minutes),
        medals: raw
            .meta
            .medals
            .as_ref()
            .and_then(convert_plugin_board_medals),
        groups,
        data_url: existing_meta.and_then(|m| m.data_url.clone()),
        extra,
    };
    meta.ensure_problem_labels();

    let teams = raw
        .teams
        .iter()
        .map(|t| BoardTeam {
            team_id: t.team_id.clone(),
            name: t.name.clone(),
            organization: t.organization.clone(),
            members: t.members.clone(),
            groups: t.groups.clone(),
        })
        .collect();
    let runs = raw
        .runs
        .iter()
        .map(|r| BoardRun {
            run_id: r.run_id.clone(),
            team_id: r.team_id.clone(),
            problem_index: r.problem_index,
            timestamp_seconds: r.timestamp_seconds,
            status: BoardRunStatus::parse_lenient(&r.status),
        })
        .collect();

    BoardContestData { meta, teams, runs }
}

fn parse_plugin_source_id(full_id: &str) -> Option<(&str, &str)> {
    let rest = full_id.strip_prefix("plugin:")?;
    rest.split_once('/')
}

/// Synchronizes all installed `info_source` plugins into `info.db`:
/// - Uninstalled plugins are removed via `uninstall_plugin_sources`.
/// - Pure declarative `[[nav_packs]]` are upserted as `plugin_nav` and ingested from disk.
/// - Pure declarative `[[declarative_feeds]]` are upserted as `declarative_feed` with `config_json`.
/// - Dynamic `[[info_feeds]]` and `nav_dynamic = true` are upserted as `plugin_feed` / `plugin_nav`.
/// - Disabled or `pending_trust` plugins have their sources marked `enabled = false` (preserving starred items).
pub fn sync_plugins_into_info_service(
    pm: &PluginManager,
    svc: &mut InfoService,
) -> Result<(), InfoError> {
    let plugins = match pm.list_plugins() {
        Ok(list) => list,
        Err(_) => return Ok(()),
    };

    let info_plugins: Vec<InstalledPlugin> = plugins
        .into_iter()
        .filter(|p| p.manifest.has_capability(PluginCapability::InfoSource))
        .collect();

    let installed_ids: HashSet<&str> = info_plugins
        .iter()
        .map(|p| p.manifest.id.as_str())
        .collect();

    // Snapshot existing plugin sources so we can clean up removed plugins and preserve per-source
    // disable toggles while the parent plugin remains enabled & trusted.
    let existing_sources = svc.list_sources(None, false)?;
    let mut existing_enabled: HashMap<String, bool> = HashMap::new();
    let mut stale_plugin_ids: HashSet<String> = HashSet::new();

    for src in &existing_sources {
        if let Some(ref pid) = src.plugin_id {
            existing_enabled.insert(src.id.clone(), src.enabled);
            if !installed_ids.contains(pid.as_str()) {
                stale_plugin_ids.insert(pid.clone());
            }
        }
    }

    for stale_pid in stale_plugin_ids {
        let _ = svc.uninstall_plugin_sources(&stale_pid);
    }

    for plugin in &info_plugins {
        let pid = &plugin.manifest.id;
        let plugin_active = plugin.enabled && !plugin.pending_trust;
        let mut current_source_ids: HashSet<String> = HashSet::new();

        // 1. Pure declarative [[nav_packs]] and [[declarative_feeds]]
        if (!plugin.manifest.nav_packs.is_empty() || !plugin.manifest.declarative_feeds.is_empty())
            && let Some(ref root) = plugin.local_dir
        {
            match load_info_pack_from_dir(root, &plugin.manifest) {
                Ok(single) => {
                    for np in &single.nav_packs {
                        let full_id = format!("plugin:{pid}/{}", np.pack_id);
                        let enabled = if plugin_active {
                            existing_enabled.get(&full_id).copied().unwrap_or(true)
                        } else {
                            false
                        };
                        let name = default_localized_name(&np.name, &np.pack_id);
                        let src = svc.upsert_plugin_source(
                            pid,
                            &np.pack_id,
                            SourceKind::PluginNav,
                            name.clone(),
                            None,
                            enabled,
                        )?;
                        if plugin_active && enabled {
                            let payload = nav_pack_to_payload(&np.document, root);
                            let _ = svc.ingest_plugin_nav(&src.id, &payload);
                        }
                        current_source_ids.insert(full_id);
                    }

                    for df in &single.declarative_feeds {
                        let full_id = format!("plugin:{pid}/{}", df.feed_id);
                        let enabled = if plugin_active {
                            existing_enabled.get(&full_id).copied().unwrap_or(true)
                        } else {
                            false
                        };
                        let name = if df.name.resolve("zh").trim().is_empty() {
                            convert_localized(&df.descriptor.name)
                        } else {
                            convert_localized(&df.name)
                        };
                        let spec = DeclarativeFeedSpec {
                            schema_version: df.descriptor.schema_version,
                            id: df.feed_id.clone(),
                            name,
                            url: df.descriptor.url.clone(),
                            mode: match df.descriptor.mode {
                                PluginDeclarativeMode::Html => DeclarativeMode::Html,
                                PluginDeclarativeMode::Json => DeclarativeMode::Json,
                            },
                            ttl_seconds: df
                                .descriptor
                                .ttl_seconds
                                .map(|t| t as i64)
                                .unwrap_or(DEFAULT_TTL_SECONDS),
                            extract: DeclarativeExtractSpec {
                                item_selector: df.descriptor.extract.item_selector.clone(),
                                title: df.descriptor.extract.title.clone(),
                                url: df.descriptor.extract.url.clone(),
                                published_at: df.descriptor.extract.published_at.clone(),
                                summary: df.descriptor.extract.summary.clone(),
                            },
                        };
                        let src = svc.add_declarative_feed(&spec, Some(pid))?;
                        if !enabled {
                            let _ = svc.set_source_enabled(&src.id, false);
                        }
                        current_source_ids.insert(full_id);
                    }
                }
                Err(err) => {
                    // Register declared sources as disabled or record error without aborting sync.
                    for np in &plugin.manifest.nav_packs {
                        let full_id = format!("plugin:{pid}/{}", np.id);
                        let name = default_localized_name(&np.name, &np.id);
                        if let Ok(src) = svc.upsert_plugin_source(
                            pid,
                            &np.id,
                            SourceKind::PluginNav,
                            name.clone(),
                            None,
                            false,
                        ) {
                            let _ = svc.record_plugin_sync_error(&src.id, &err.to_string());
                        }
                        current_source_ids.insert(full_id);
                    }
                }
            }
        }

        // 2. Dynamic [[info_feeds]]
        for feed in &plugin.manifest.info_feeds {
            let full_id = format!("plugin:{pid}/{}", feed.id);
            let enabled = if plugin_active {
                existing_enabled.get(&full_id).copied().unwrap_or(true)
            } else {
                false
            };
            let name = default_localized_name(&feed.name, &feed.id);
            let initial_filter = xcpc_info::SourceFilter {
                exclude_keywords: feed.default_exclude_keywords.clone(),
                include_keywords: Vec::new(),
            };
            let _ = svc.upsert_plugin_source_with_filter(
                pid,
                &feed.id,
                SourceKind::PluginFeed,
                &name,
                feed.ttl_seconds.map(|t| t as i64),
                enabled,
                initial_filter,
            )?;
            current_source_ids.insert(full_id);
        }

        // 3. Dynamic nav_dynamic = true
        if plugin.manifest.nav_dynamic.unwrap_or(false) {
            let full_id = format!("plugin:{pid}/nav");
            let enabled = if plugin_active {
                existing_enabled.get(&full_id).copied().unwrap_or(true)
            } else {
                false
            };
            let _ = svc.upsert_plugin_source(
                pid,
                "nav",
                SourceKind::PluginNav,
                &plugin.manifest.name,
                None,
                enabled,
            )?;
            current_source_ids.insert(full_id);
        }

        // 4. Dynamic [[board_sources]] (Phase 9B)
        for board_src in &plugin.manifest.board_sources {
            let full_id = format!("plugin:{pid}/{}", board_src.id);
            let enabled = if plugin_active {
                existing_enabled.get(&full_id).copied().unwrap_or(true)
            } else {
                false
            };
            let name = default_localized_name(&board_src.name, &board_src.id);
            let _ = svc.upsert_plugin_source(
                pid,
                &board_src.id,
                SourceKind::PluginBoard,
                name,
                None,
                enabled,
            )?;
            current_source_ids.insert(full_id);
        }

        if !plugin_active {
            let _ = svc.set_plugin_enabled(pid, false);
        }

        // Clean up any sources that belonged to this plugin in an older version but were removed
        // from its manifest (only remove nav/non-feed or unstarred if manifest dropped them).
        for src in &existing_sources {
            if src.plugin_id.as_deref() == Some(pid.as_str())
                && !current_source_ids.contains(&src.id)
            {
                let _ = svc.remove_source(&src.id);
            }
        }
    }

    Ok(())
}

enum DynamicPluginFetchOutcome {
    Feed(Result<Vec<FeedItemInput>, String>),
    Nav(Result<NavPayloadInput, String>),
    BoardIndex(Result<Vec<BoardContestMeta>, String>),
}

/// Syncs one or all info sources (native `feed_url` / `nav_url` / board sources,
/// Tier-2 `declarative_feed`, and Tier-3 `plugin_feed` / `plugin_nav` / `plugin_board`)
/// with bounded concurrency (`MAX_SYNC_CONCURRENCY = 4`).
pub fn sync_info_sources_with_host(
    pm: &PluginManager,
    svc: &mut InfoService,
    source_id: Option<&str>,
    force: bool,
    http_client: Arc<dyn HttpClient>,
    credentials: Arc<dyn CredentialStore>,
) -> Result<Vec<SyncResult>, InfoError> {
    sync_plugins_into_info_service(pm, svc)?;

    let plugins_by_id: HashMap<String, InstalledPlugin> = pm
        .list_plugins()
        .unwrap_or_default()
        .into_iter()
        .map(|p| (p.manifest.id.clone(), p))
        .collect();

    let now = now_unix_secs();

    if let Some(sid) = source_id {
        let source = svc
            .get_source(sid)?
            .ok_or_else(|| InfoError::NotFound(format!("source not found: {sid}")))?;
        if !source.kind.is_plugin() {
            let res = svc.sync_source(sid, force)?;
            return Ok(vec![res]);
        }
        let res = sync_single_plugin_source(
            pm,
            svc,
            &source,
            &plugins_by_id,
            now,
            force,
            http_client,
            credentials,
        )?;
        return Ok(vec![res]);
    }

    // 1. Sync all native & Tier-2 declarative sources (bounded concurrency 4 inside InfoService).
    let mut results = svc.sync_all(force)?;

    // 2. Collect enabled plugin sources that are due for dynamic sync.
    let plugin_sources: Vec<InfoSource> = svc
        .list_sources(None, true)?
        .into_iter()
        .filter(|s| s.kind.is_plugin())
        .collect();

    let mut to_fetch: Vec<(InfoSource, String, String)> = Vec::new();
    for src in plugin_sources {
        let Some((pid, local_id)) =
            parse_plugin_source_id(&src.id).map(|(p, l)| (p.to_owned(), l.to_owned()))
        else {
            continue;
        };
        let Some(plugin) = plugins_by_id.get(pid.as_str()) else {
            continue;
        };
        if !plugin.enabled || plugin.pending_trust {
            continue;
        }
        // Pure declarative nav_packs were already ingested from disk in sync_plugins_into_info_service.
        if src.kind == SourceKind::PluginNav
            && plugin.manifest.nav_packs.iter().any(|np| np.id == local_id)
        {
            continue;
        }
        if !InfoService::should_sync_source(&src, now, force) {
            results.push(SyncResult {
                source_id: src.id,
                status: SyncStatus::SkippedCooldown,
                items_upserted: 0,
                items_pruned: 0,
                warnings: Vec::new(),
                error: None,
            });
            continue;
        }
        to_fetch.push((src, pid, local_id));
    }

    // 3. Execute dynamic QuickJS plugin fetches in bounded batches of MAX_SYNC_CONCURRENCY (4).
    for chunk in to_fetch.chunks(MAX_SYNC_CONCURRENCY) {
        let outcomes: Vec<(&InfoSource, DynamicPluginFetchOutcome)> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|(src, pid, local_id)| {
                    let http = Arc::clone(&http_client);
                    let creds = Arc::clone(&credentials);
                    let pid = pid.clone();
                    let local_id = local_id.clone();
                    let source_id_owned = src.id.clone();
                    let since = src.last_synced_at;
                    let kind = src.kind;
                    s.spawn(move || {
                        let outcome = match kind {
                            SourceKind::PluginFeed => {
                                let ctx = InfoFeedFetchContext {
                                    feed_id: local_id,
                                    since,
                                };
                                match pm.fetch_info_feed_with_host(&pid, &ctx, http, creds) {
                                    Ok(res) => DynamicPluginFetchOutcome::Feed(Ok(res
                                        .items
                                        .iter()
                                        .map(plugin_feed_item_to_input)
                                        .collect())),
                                    Err(err) => {
                                        DynamicPluginFetchOutcome::Feed(Err(err.to_string()))
                                    }
                                }
                            }
                            SourceKind::PluginBoard => {
                                let ctx = PluginBoardIndexContext {
                                    board_source_id: local_id,
                                };
                                match pm.fetch_board_index_with_host(&pid, &ctx, http, creds) {
                                    Ok(res) => DynamicPluginFetchOutcome::BoardIndex(Ok(res
                                        .contests
                                        .iter()
                                        .map(|e| {
                                            plugin_board_index_entry_to_meta(&source_id_owned, e)
                                        })
                                        .collect())),
                                    Err(err) => {
                                        DynamicPluginFetchOutcome::BoardIndex(Err(err.to_string()))
                                    }
                                }
                            }
                            _ => match pm.fetch_info_nav_with_host(&pid, http, creds) {
                                Ok(res) => {
                                    DynamicPluginFetchOutcome::Nav(Ok(dynamic_nav_to_payload(&res)))
                                }
                                Err(err) => DynamicPluginFetchOutcome::Nav(Err(err.to_string())),
                            },
                        };
                        (src, outcome)
                    })
                })
                .collect();

            handles
                .into_iter()
                .map(|h| {
                    h.join()
                        .unwrap_or_else(|_| panic!("plugin info sync worker panicked"))
                })
                .collect()
        });

        for (src, outcome) in outcomes {
            let res = apply_dynamic_plugin_outcome(svc, &src.id, outcome)?;
            results.push(res);
        }
    }

    Ok(results)
}

#[allow(clippy::too_many_arguments)]
fn sync_single_plugin_source(
    pm: &PluginManager,
    svc: &mut InfoService,
    source: &InfoSource,
    plugins_by_id: &HashMap<String, InstalledPlugin>,
    now: i64,
    force: bool,
    http_client: Arc<dyn HttpClient>,
    credentials: Arc<dyn CredentialStore>,
) -> Result<SyncResult, InfoError> {
    if !InfoService::should_sync_source(source, now, force) {
        return Ok(SyncResult {
            source_id: source.id.clone(),
            status: SyncStatus::SkippedCooldown,
            items_upserted: 0,
            items_pruned: 0,
            warnings: Vec::new(),
            error: None,
        });
    }

    let Some((pid, local_id)) = parse_plugin_source_id(&source.id) else {
        return Err(InfoError::InvalidSource(format!(
            "invalid plugin source id: {}",
            source.id
        )));
    };
    let Some(plugin) = plugins_by_id.get(pid) else {
        let msg = format!("plugin '{pid}' is not installed");
        let _ = svc.record_plugin_sync_error(&source.id, &msg);
        return Ok(SyncResult {
            source_id: source.id.clone(),
            status: SyncStatus::Error,
            items_upserted: 0,
            items_pruned: 0,
            warnings: Vec::new(),
            error: Some(msg),
        });
    };
    if !plugin.enabled || plugin.pending_trust {
        let msg = if plugin.pending_trust {
            format!("plugin '{pid}' is pending trust approval")
        } else {
            format!("plugin '{pid}' is disabled")
        };
        let _ = svc.record_plugin_sync_error(&source.id, &msg);
        return Ok(SyncResult {
            source_id: source.id.clone(),
            status: SyncStatus::Error,
            items_upserted: 0,
            items_pruned: 0,
            warnings: Vec::new(),
            error: Some(msg),
        });
    }

    if source.kind == SourceKind::PluginNav
        && plugin.manifest.nav_packs.iter().any(|np| np.id == local_id)
        && let Some(ref root) = plugin.local_dir
    {
        match load_info_pack_from_dir(root, &plugin.manifest) {
            Ok(single) => {
                if let Some(np) = single.nav_packs.iter().find(|n| n.pack_id == local_id) {
                    let payload = nav_pack_to_payload(&np.document, root);
                    return svc.ingest_plugin_nav(&source.id, &payload);
                }
            }
            Err(err) => {
                let msg = err.to_string();
                let _ = svc.record_plugin_sync_error(&source.id, &msg);
                return Ok(SyncResult {
                    source_id: source.id.clone(),
                    status: SyncStatus::Error,
                    items_upserted: 0,
                    items_pruned: 0,
                    warnings: Vec::new(),
                    error: Some(msg),
                });
            }
        }
    }

    let outcome = match source.kind {
        SourceKind::PluginFeed => {
            let ctx = InfoFeedFetchContext {
                feed_id: local_id.to_owned(),
                since: source.last_synced_at,
            };
            match pm.fetch_info_feed_with_host(pid, &ctx, http_client, credentials) {
                Ok(res) => DynamicPluginFetchOutcome::Feed(Ok(res
                    .items
                    .iter()
                    .map(plugin_feed_item_to_input)
                    .collect())),
                Err(err) => DynamicPluginFetchOutcome::Feed(Err(err.to_string())),
            }
        }
        SourceKind::PluginBoard => {
            let ctx = PluginBoardIndexContext {
                board_source_id: local_id.to_owned(),
            };
            match pm.fetch_board_index_with_host(pid, &ctx, http_client, credentials) {
                Ok(res) => DynamicPluginFetchOutcome::BoardIndex(Ok(res
                    .contests
                    .iter()
                    .map(|e| plugin_board_index_entry_to_meta(&source.id, e))
                    .collect())),
                Err(err) => DynamicPluginFetchOutcome::BoardIndex(Err(err.to_string())),
            }
        }
        _ => match pm.fetch_info_nav_with_host(pid, http_client, credentials) {
            Ok(res) => DynamicPluginFetchOutcome::Nav(Ok(dynamic_nav_to_payload(&res))),
            Err(err) => DynamicPluginFetchOutcome::Nav(Err(err.to_string())),
        },
    };

    apply_dynamic_plugin_outcome(svc, &source.id, outcome)
}

fn apply_dynamic_plugin_outcome(
    svc: &mut InfoService,
    source_id: &str,
    outcome: DynamicPluginFetchOutcome,
) -> Result<SyncResult, InfoError> {
    match outcome {
        DynamicPluginFetchOutcome::Feed(Ok(items)) => svc.ingest_plugin_feed(source_id, &items),
        DynamicPluginFetchOutcome::Nav(Ok(payload)) => svc.ingest_plugin_nav(source_id, &payload),
        DynamicPluginFetchOutcome::BoardIndex(Ok(metas)) => {
            svc.ingest_plugin_board_index(source_id, &metas)
        }
        DynamicPluginFetchOutcome::Feed(Err(msg))
        | DynamicPluginFetchOutcome::Nav(Err(msg))
        | DynamicPluginFetchOutcome::BoardIndex(Err(msg)) => {
            let _ = svc.record_plugin_sync_error(source_id, &msg);
            Ok(SyncResult {
                source_id: source_id.to_owned(),
                status: SyncStatus::Error,
                items_upserted: 0,
                items_pruned: 0,
                warnings: Vec::new(),
                error: Some(msg),
            })
        }
    }
}

fn parse_nullable_str_field(
    obj: &serde_json::Map<String, Value>,
    key: &str,
) -> Result<Option<Option<String>>, String> {
    match obj.get(key) {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::String(s)) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                Ok(Some(None))
            } else {
                Ok(Some(Some(trimmed.to_owned())))
            }
        }
        Some(_) => Err(format!("'{key}' must be a string or null")),
    }
}

fn parse_custom_nav_patch_json(raw: &str) -> Result<CustomNavPatch, String> {
    let val: Value =
        serde_json::from_str(raw).map_err(|e| format!("invalid custom nav patch JSON: {e}"))?;
    let obj = val
        .as_object()
        .ok_or_else(|| "custom nav patch must be a JSON object".to_owned())?;

    let opt_string = |key: &str| -> Result<Option<String>, String> {
        match obj.get(key) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            Some(_) => Err(format!("'{key}' must be a string")),
        }
    };

    let tags = match obj.get("tags") {
        None | Some(Value::Null) => None,
        Some(Value::Array(arr)) => {
            let mut out = Vec::with_capacity(arr.len());
            for item in arr {
                let s = item
                    .as_str()
                    .ok_or_else(|| "'tags' entries must be strings".to_owned())?;
                out.push(s.to_owned());
            }
            Some(out)
        }
        Some(_) => return Err("'tags' must be an array of strings".to_owned()),
    };

    Ok(CustomNavPatch {
        title: opt_string("title")?,
        url: parse_nullable_str_field(obj, "url")?,
        category: opt_string("category")?,
        description: opt_string("description")?,
        tags,
        copy_value: parse_nullable_str_field(obj, "copy_value")?,
        copy_label: parse_nullable_str_field(obj, "copy_label")?,
        meta: parse_nullable_str_field(obj, "meta")?,
        note: parse_nullable_str_field(obj, "note")?,
        detail: parse_nullable_str_field(obj, "detail")?,
    })
}

fn icon_request(key: &str) -> xcpc_info::IconRequest {
    match key.strip_prefix("img:") {
        Some(url) => xcpc_info::IconRequest::Image(url.to_owned()),
        None => xcpc_info::IconRequest::Page(key.to_owned()),
    }
}

pub fn open_info_service_in_dir(data_dir: &Path) -> Result<InfoService, InfoError> {
    InfoService::open(data_dir.join(DB_FILENAME))
}

impl State {
    fn open_info_service(&self) -> Result<(std::path::PathBuf, InfoService), (String, String)> {
        let dir = self
            .effective_data_dir()
            .map_err(|e| ("data_dir".to_owned(), e))?;
        let svc = open_info_service_in_dir(&dir)
            .map_err(|e| (info_err_code(&e).to_owned(), e.to_string()))?;
        Ok((dir, svc))
    }

    /// Cached site icons for `keys` (a page URL, or `img:<url>` for an explicit icon image),
    /// without network access: `{ "icons": { key: dataUri }, "pending": [key] }`, where `pending`
    /// lists the keys worth resolving in the background (missing or stale).
    pub fn info_icons_cached(&self, keys: &[String]) -> JsonReportResultJs {
        let dir = match self.effective_data_dir() {
            Ok(d) => d,
            Err(e) => return err_json("data_dir", e),
        };
        let store = xcpc_info::FaviconStore::new(&dir, Arc::new(xcpc_info::HttpFetcher::new()));
        let mut icons = serde_json::Map::new();
        let mut pending = Vec::new();
        for key in keys {
            let req = icon_request(key);
            if let Some(uri) = store.cached(&req) {
                icons.insert(key.clone(), serde_json::Value::String(uri));
            }
            if store.needs_resolve(&req) {
                pending.push(key.clone());
            }
        }
        ok_json(&serde_json::json!({ "icons": icons, "pending": pending }))
    }

    /// Fetches and caches site icons for `keys` (bounded concurrency); `{ "icons": { key: dataUri } }`
    /// for the keys that have one.
    pub fn info_icons_resolve(&self, keys: &[String]) -> JsonReportResultJs {
        let dir = match self.effective_data_dir() {
            Ok(d) => d,
            Err(e) => return err_json("data_dir", e),
        };
        let store = xcpc_info::FaviconStore::new(&dir, Arc::new(xcpc_info::HttpFetcher::new()));
        let mut icons = serde_json::Map::new();
        for chunk in keys.chunks(6) {
            let resolved: Vec<(String, Option<String>)> = std::thread::scope(|scope| {
                let handles: Vec<_> = chunk
                    .iter()
                    .map(|key| {
                        let store = &store;
                        scope.spawn(move || (key.clone(), store.resolve(&icon_request(key))))
                    })
                    .collect();
                handles.into_iter().filter_map(|h| h.join().ok()).collect()
            });
            for (key, uri) in resolved {
                if let Some(uri) = uri {
                    icons.insert(key, serde_json::Value::String(uri));
                }
            }
        }
        ok_json(&serde_json::json!({ "icons": icons }))
    }

    /// Best-effort sync of all installed `info_source` plugins into `<dataDir>/info.db`.
    pub fn sync_plugin_info_sources(&self) {
        if let Ok((dir, mut svc)) = self.open_info_service() {
            let pm = PluginManager::new(dir);
            let _ = sync_plugins_into_info_service(&pm, &mut svc);
        }
    }

    /// Plugin lifecycle hook: called when a plugin is enabled or disabled.
    pub(crate) fn handle_info_plugin_enabled(&self, plugin_id: &str, enabled: bool) {
        if let Ok((dir, mut svc)) = self.open_info_service() {
            let _ = svc.set_plugin_enabled(plugin_id, enabled);
            if enabled {
                let pm = PluginManager::new(dir);
                let _ = sync_plugins_into_info_service(&pm, &mut svc);
            }
        }
    }

    /// Plugin lifecycle hook: called when a plugin is trusted.
    pub(crate) fn handle_info_plugin_trusted(&self, plugin_id: &str) {
        if let Ok((dir, mut svc)) = self.open_info_service() {
            let pm = PluginManager::new(dir);
            let is_enabled = pm
                .list_plugins()
                .ok()
                .and_then(|list| list.into_iter().find(|p| p.manifest.id == plugin_id))
                .map(|p| p.enabled)
                .unwrap_or(false);
            if is_enabled {
                let _ = svc.set_plugin_enabled(plugin_id, true);
            }
            let _ = sync_plugins_into_info_service(&pm, &mut svc);
        }
    }

    /// Plugin lifecycle hook: called when a plugin is uninstalled (or reverted to builtin).
    pub(crate) fn handle_info_plugin_uninstalled(&self, plugin_id: &str) {
        if let Ok((dir, mut svc)) = self.open_info_service() {
            let _ = svc.uninstall_plugin_sources(plugin_id);
            let pm = PluginManager::new(dir);
            let _ = sync_plugins_into_info_service(&pm, &mut svc);
        }
    }

    // ---- Source CRUD -------------------------------------------------------------------

    pub fn info_list_sources(
        &self,
        kind: Option<String>,
        enabled_only: bool,
    ) -> JsonReportResultJs {
        let parsed_kind = match kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => match SourceKind::from_str(raw) {
                Ok(k) => Some(k),
                Err(e) => return err_json(info_err_code(&e), e.to_string()),
            },
            None => None,
        };
        let (dir, mut svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        let _ = sync_plugins_into_info_service(&pm, &mut svc);
        match svc.list_sources(parsed_kind, enabled_only) {
            Ok(sources) => ok_json(&sources),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_add_feed_source(
        &self,
        url: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.add_feed_source(url, name, ttl_seconds) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_add_nav_source(
        &self,
        url_or_path: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.add_nav_source(url_or_path, name, ttl_seconds) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_add_declarative_feed_source(
        &self,
        descriptor_raw: &str,
        hint_ext: Option<&str>,
    ) -> JsonReportResultJs {
        let spec = match parse_declarative_descriptor(descriptor_raw.as_bytes(), hint_ext) {
            Ok(s) => s,
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.add_declarative_feed(&spec, None) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_source(
        &self,
        id: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
        enabled: Option<bool>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_source(id, name, ttl_seconds, enabled) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_set_source_filter(
        &self,
        id: &str,
        exclude_keywords: Vec<String>,
        include_keywords: Vec<String>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let filter = xcpc_info::SourceFilter {
            exclude_keywords,
            include_keywords,
        };
        match svc.set_source_filter(id, &filter) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_remove_source(&self, id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.remove_source(id) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("source not found: {id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    // ---- Sync --------------------------------------------------------------------------

    pub fn info_sync(&self, source_id: Option<&str>, force: bool) -> JsonReportResultJs {
        self.info_sync_with_host(
            source_id,
            force,
            Arc::new(UreqHttpClient::new()),
            Arc::new(SystemKeyringStore::new()),
        )
    }

    pub fn info_sync_with_host(
        &self,
        source_id: Option<&str>,
        force: bool,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let (dir, mut svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        match sync_info_sources_with_host(&pm, &mut svc, source_id, force, http_client, credentials)
        {
            Ok(results) => ok_json(&results),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    // ---- Feed Items --------------------------------------------------------------------

    pub fn info_list_items(
        &self,
        source_id: Option<&str>,
        unread_only: bool,
        starred_only: bool,
        query: Option<&str>,
        limit: Option<u32>,
        offset: Option<u32>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let q = FeedQuery {
            source_id: source_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            unread_only,
            starred_only,
            query: query
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            limit: limit.map(|v| v as usize),
            offset: offset.map(|v| v as usize),
        };
        match svc.list_items(&q) {
            Ok(items) => ok_json(&items),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_get_item(&self, id: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.get_item(id) {
            Ok(Some(item)) => ok_json(&item),
            Ok(None) => err_json("not_found", format!("item not found: {id}")),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_mark_item_read(&self, id: &str, is_read: bool) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.mark_read(id, is_read) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("item not found: {id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_mark_all_read(&self, source_id: Option<&str>) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let src = source_id.map(str::trim).filter(|s| !s.is_empty());
        match svc.mark_all_read(src) {
            Ok(updated) => ok_json(&json!({ "updated": updated })),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_toggle_item_star(&self, id: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.toggle_starred(id) {
            Ok(is_starred) => ok_json(&json!({ "id": id, "is_starred": is_starred })),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_set_item_star(&self, id: &str, is_starred: bool) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.set_starred(id, is_starred) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("item not found: {id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    // ---- Navigation --------------------------------------------------------------------

    pub fn info_list_nav(
        &self,
        category: Option<&str>,
        query: Option<&str>,
        pinned_only: bool,
    ) -> JsonReportResultJs {
        let (dir, mut svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        let _ = sync_plugins_into_info_service(&pm, &mut svc);
        let q = NavQuery {
            category: category
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            query: query
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            pinned_only,
        };
        match svc.list_nav(&q) {
            Ok(nav) => ok_json(&nav),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_add_custom_nav(&self, input_json: &str) -> JsonReportResultJs {
        let input: CustomNavInput = match serde_json::from_str(input_json) {
            Ok(v) => v,
            Err(e) => {
                return err_json("invalid_arguments", format!("invalid custom nav JSON: {e}"));
            }
        };
        self.info_add_custom_nav_input(&input)
    }

    pub fn info_add_custom_nav_input(&self, input: &CustomNavInput) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.add_custom_nav(input) {
            Ok(entry) => ok_json(&entry),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_custom_nav(&self, id: &str, patch_json: &str) -> JsonReportResultJs {
        let patch = match parse_custom_nav_patch_json(patch_json) {
            Ok(p) => p,
            Err(msg) => return err_json("invalid_arguments", msg),
        };
        self.info_update_custom_nav_patch(id, &patch)
    }

    pub fn info_update_custom_nav_patch(
        &self,
        id: &str,
        patch: &CustomNavPatch,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_custom_nav(id, patch) {
            Ok(entry) => ok_json(&entry),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_remove_custom_nav(&self, id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.remove_custom_nav(id) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("custom nav not found: {id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_pin_nav(&self, entry_id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.pin_nav(entry_id) {
            Ok(()) => ActionResult::ok(),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_unpin_nav(&self, entry_id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.unpin_nav(entry_id) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("nav pin not found: {entry_id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    // ---- OPML Import / Export ----------------------------------------------------------

    pub fn info_import_opml(&self, opml_content: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.import_opml_bytes(opml_content.as_bytes()) {
            Ok(report) => ok_json(&report),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_export_opml(&self, title: Option<&str>) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.export_opml_string(title) {
            Ok(opml) => JsonReportResultJs {
                ok: true,
                report_json: Some(json!({ "opml": opml }).to_string()),
                markdown: Some(opml),
                error: None,
                code: None,
            },
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    // ---- Phase 9B: Boards & Local VP ---------------------------------------------------

    pub fn info_add_board_source(
        &self,
        url: &str,
        kind: Option<&str>,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
    ) -> JsonReportResultJs {
        let resolved_kind = match resolve_board_source_kind(url, kind) {
            Ok(k) => k,
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.add_board_source(resolved_kind, url, name, ttl_seconds) {
            Ok(source) => ok_json(&source),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_import_local_board(&self, path: &str) -> JsonReportResultJs {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return err_json("invalid_arguments", "board path cannot be empty");
        }
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.import_local_board(Path::new(trimmed)) {
            Ok(summary) => ok_json(&summary),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_clear_board_cache(&self) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.clear_board_cache() {
            Ok(removed) => ok_json(&json!({ "removed": removed })),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn info_list_boards(
        &self,
        source_id: Option<&str>,
        query: Option<&str>,
        year: Option<i32>,
        category: Option<&str>,
        cached_only: bool,
        limit: Option<u32>,
        offset: Option<u32>,
    ) -> JsonReportResultJs {
        let (dir, mut svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        let _ = sync_plugins_into_info_service(&pm, &mut svc);
        let q = BoardContestQuery {
            source_id: source_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            query: query
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            year,
            category: category
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            cached_only,
            limit: limit.map(|v| v as usize),
            offset: offset.map(|v| v as usize),
        };
        match svc.list_board_contests(&q) {
            Ok(contests) => ok_json(&contests),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn info_get_board_standings(
        &self,
        contest_id: &str,
        cutoff_seconds: Option<u64>,
        apply_freeze: bool,
        rule_set: Option<&str>,
        group_filter: Option<&str>,
        team_query: Option<&str>,
        org_query: Option<&str>,
    ) -> JsonReportResultJs {
        self.info_get_board_standings_with_host(
            contest_id,
            cutoff_seconds,
            apply_freeze,
            rule_set,
            group_filter,
            team_query,
            org_query,
            Arc::new(UreqHttpClient::new()),
            Arc::clone(&self.credentials),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn info_get_board_standings_with_host(
        &self,
        contest_id: &str,
        cutoff_seconds: Option<u64>,
        apply_freeze: bool,
        rule_set: Option<&str>,
        group_filter: Option<&str>,
        team_query: Option<&str>,
        org_query: Option<&str>,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let parsed_rule = match rule_set.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => match BoardRuleSet::from_str(raw) {
                Ok(r) => r,
                Err(e) => return err_json(info_err_code(&e), e.to_string()),
            },
            None => BoardRuleSet::Original,
        };
        let (dir, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        let data = match ensure_board_contest_data_loaded_with_host(
            &pm,
            &svc,
            contest_id,
            false,
            http_client,
            credentials,
        ) {
            Ok(d) => d,
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let opts = StandingsOptions {
            cutoff_seconds,
            apply_freeze,
            rule_set: parsed_rule,
            group_filter: group_filter.map(str::trim).filter(|s| !s.is_empty()),
            team_query: team_query.map(str::trim).filter(|s| !s.is_empty()),
            org_query: org_query.map(str::trim).filter(|s| !s.is_empty()),
            virtual_team: None,
        };
        ok_json(&compute_standings(&data, &opts))
    }

    pub fn info_get_board_team_timeline(
        &self,
        contest_id: &str,
        team_id: &str,
        cutoff_seconds: Option<u64>,
        apply_freeze: bool,
    ) -> JsonReportResultJs {
        self.info_get_board_team_timeline_with_host(
            contest_id,
            team_id,
            cutoff_seconds,
            apply_freeze,
            Arc::new(UreqHttpClient::new()),
            Arc::clone(&self.credentials),
        )
    }

    pub fn info_get_board_team_timeline_with_host(
        &self,
        contest_id: &str,
        team_id: &str,
        cutoff_seconds: Option<u64>,
        apply_freeze: bool,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let (dir, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        let data = match ensure_board_contest_data_loaded_with_host(
            &pm,
            &svc,
            contest_id,
            false,
            http_client,
            credentials,
        ) {
            Ok(d) => d,
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        ok_json(&team_timeline(&data, team_id, cutoff_seconds, apply_freeze))
    }

    pub fn info_start_vp(&self, input_json: &str) -> JsonReportResultJs {
        let input: VpStartInput = match serde_json::from_str(input_json) {
            Ok(v) => v,
            Err(e) => {
                return err_json(
                    "invalid_arguments",
                    format!("invalid VP start input JSON: {e}"),
                );
            }
        };
        self.info_start_vp_input(&input)
    }

    pub fn info_start_vp_input(&self, input: &VpStartInput) -> JsonReportResultJs {
        let rule_set = match input
            .rule_set
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => match BoardRuleSet::from_str(raw) {
                Ok(r) => r,
                Err(e) => return err_json(info_err_code(&e), e.to_string()),
            },
            None => BoardRuleSet::Original,
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.start_vp(
            &input.contest_id,
            &input.team_name,
            input.apply_freeze,
            rule_set,
            input.oj_bindings.clone(),
        ) {
            Ok(session) => ok_json(&session),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_get_vp_session(&self, session_id: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.get_vp_session(session_id) {
            Ok(Some(session)) => ok_json(&session),
            Ok(None) => err_json("not_found", format!("VP session not found: {session_id}")),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_list_vp_sessions(
        &self,
        contest_id: Option<&str>,
        limit: Option<u32>,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let cid = contest_id.map(str::trim).filter(|s| !s.is_empty());
        match svc.list_vp_sessions(cid, limit.map(|v| v as usize)) {
            Ok(sessions) => ok_json(&sessions),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_list_vp_runs(&self, session_id: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.list_vp_runs(session_id) {
            Ok(runs) => ok_json(&runs),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_vp_elapsed(
        &self,
        session_id: &str,
        elapsed_seconds: u64,
    ) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_vp_elapsed(session_id, elapsed_seconds) {
            Ok(session) => ok_json(&session),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_vp_settings(
        &self,
        session_id: &str,
        patch_json: &str,
    ) -> JsonReportResultJs {
        let patch: VpSettingsPatch = match serde_json::from_str(patch_json) {
            Ok(v) => v,
            Err(e) => {
                return err_json(
                    "invalid_arguments",
                    format!("invalid VP settings patch JSON: {e}"),
                );
            }
        };
        self.info_update_vp_settings_input(session_id, &patch)
    }

    pub fn info_update_vp_settings_input(
        &self,
        session_id: &str,
        patch: &VpSettingsPatch,
    ) -> JsonReportResultJs {
        let rule_set = match patch
            .rule_set
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => match BoardRuleSet::from_str(raw) {
                Ok(r) => Some(r),
                Err(e) => return err_json(info_err_code(&e), e.to_string()),
            },
            None => None,
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_vp_settings(
            session_id,
            patch.apply_freeze,
            rule_set,
            patch.oj_bindings.as_deref(),
        ) {
            Ok(session) => ok_json(&session),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_add_vp_run(&self, session_id: &str, input_json: &str) -> JsonReportResultJs {
        let input: VpAddRunInput = match serde_json::from_str(input_json) {
            Ok(v) => v,
            Err(e) => {
                return err_json(
                    "invalid_arguments",
                    format!("invalid VP run input JSON: {e}"),
                );
            }
        };
        self.info_add_vp_run_input(session_id, &input)
    }

    pub fn info_add_vp_run_input(
        &self,
        session_id: &str,
        input: &VpAddRunInput,
    ) -> JsonReportResultJs {
        let status = match BoardRunStatus::from_str(&input.status) {
            Ok(s) => s,
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let problem_index = match input.problem_index {
            Some(idx) => idx,
            None => {
                let Some(label) = input
                    .problem_label
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                else {
                    return err_json(
                        "invalid_arguments",
                        "either 'problem_index' or 'problem_label' is required",
                    );
                };
                let session = match svc.get_vp_session(session_id) {
                    Ok(Some(s)) => s,
                    Ok(None) => {
                        return err_json(
                            "not_found",
                            format!("VP session not found: {session_id}"),
                        );
                    }
                    Err(e) => return err_json(info_err_code(&e), e.to_string()),
                };
                let summary = match svc.get_board_contest_meta(&session.contest_id) {
                    Ok(Some(m)) => m,
                    Ok(None) => {
                        return err_json(
                            "not_found",
                            format!("board contest not found: {}", session.contest_id),
                        );
                    }
                    Err(e) => return err_json(info_err_code(&e), e.to_string()),
                };
                match summary.meta.resolve_problem_index(label) {
                    Some(idx) => idx,
                    None => {
                        return err_json(
                            "validation",
                            format!("unknown problem label '{label}' for contest {}", summary.id),
                        );
                    }
                }
            }
        };
        match svc.add_vp_run(
            session_id,
            problem_index,
            input.timestamp_seconds,
            status,
            input.source.as_deref(),
            input.external_run_id.as_deref(),
        ) {
            Ok(run) => ok_json(&run),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_vp_run(&self, run_id: &str, patch_json: &str) -> JsonReportResultJs {
        let patch: VpUpdateRunPatch = match serde_json::from_str(patch_json) {
            Ok(v) => v,
            Err(e) => {
                return err_json(
                    "invalid_arguments",
                    format!("invalid VP run patch JSON: {e}"),
                );
            }
        };
        self.info_update_vp_run_input(run_id, &patch)
    }

    pub fn info_update_vp_run_input(
        &self,
        run_id: &str,
        patch: &VpUpdateRunPatch,
    ) -> JsonReportResultJs {
        let status = match patch
            .status
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => match BoardRunStatus::from_str(raw) {
                Ok(s) => Some(s),
                Err(e) => return err_json(info_err_code(&e), e.to_string()),
            },
            None => None,
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_vp_run(run_id, patch.problem_index, patch.timestamp_seconds, status) {
            Ok(run) => ok_json(&run),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_delete_vp_run(&self, session_id: &str, run_id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        if !session_id.trim().is_empty() {
            match svc.list_vp_runs(session_id) {
                Ok(runs) if !runs.iter().any(|r| r.id == run_id) => {
                    return ActionResult::err(
                        "not_found",
                        format!("VP run '{run_id}' not found in session '{session_id}'"),
                    );
                }
                Ok(_) => {}
                Err(e) => return ActionResult::err(info_err_code(&e), e.to_string()),
            }
        }
        match svc.delete_vp_run(run_id) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => ActionResult::err("not_found", format!("VP run not found: {run_id}")),
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_compute_vp_standings(
        &self,
        session_id: &str,
        group_filter: Option<&str>,
        team_query: Option<&str>,
        org_query: Option<&str>,
    ) -> JsonReportResultJs {
        self.info_compute_vp_standings_with_host(
            session_id,
            group_filter,
            team_query,
            org_query,
            Arc::new(UreqHttpClient::new()),
            Arc::clone(&self.credentials),
        )
    }

    pub fn info_compute_vp_standings_with_host(
        &self,
        session_id: &str,
        group_filter: Option<&str>,
        team_query: Option<&str>,
        org_query: Option<&str>,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let (dir, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let session = match svc.get_vp_session(session_id) {
            Ok(Some(s)) => s,
            Ok(None) => {
                return err_json("not_found", format!("VP session not found: {session_id}"));
            }
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let pm = PluginManager::new(dir);
        if let Err(e) = ensure_board_contest_data_loaded_with_host(
            &pm,
            &svc,
            &session.contest_id,
            false,
            http_client,
            credentials,
        ) {
            return err_json(info_err_code(&e), e.to_string());
        }
        match svc.compute_vp_standings(
            session_id,
            group_filter.map(str::trim).filter(|s| !s.is_empty()),
            team_query.map(str::trim).filter(|s| !s.is_empty()),
            org_query.map(str::trim).filter(|s| !s.is_empty()),
        ) {
            Ok(standings) => ok_json(&standings),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_finish_vp(
        &self,
        session_id: &str,
        elapsed_seconds: Option<u64>,
    ) -> JsonReportResultJs {
        self.info_finish_vp_with_host(
            session_id,
            elapsed_seconds,
            Arc::new(UreqHttpClient::new()),
            Arc::clone(&self.credentials),
        )
    }

    pub fn info_finish_vp_with_host(
        &self,
        session_id: &str,
        elapsed_seconds: Option<u64>,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let (dir, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let session = match svc.get_vp_session(session_id) {
            Ok(Some(s)) => s,
            Ok(None) => {
                return err_json("not_found", format!("VP session not found: {session_id}"));
            }
            Err(e) => return err_json(info_err_code(&e), e.to_string()),
        };
        let pm = PluginManager::new(dir);
        if let Err(e) = ensure_board_contest_data_loaded_with_host(
            &pm,
            &svc,
            &session.contest_id,
            false,
            http_client,
            credentials,
        ) {
            return err_json(info_err_code(&e), e.to_string());
        }
        match svc.finish_vp(session_id, elapsed_seconds) {
            Ok(summary) => ok_json(&summary),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_update_vp_notes(&self, session_id: &str, notes_md: &str) -> JsonReportResultJs {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match svc.update_vp_notes(session_id, notes_md) {
            Ok(session) => ok_json(&session),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_delete_vp_session(&self, session_id: &str) -> ActionResult {
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return ActionResult::err(code, msg),
        };
        match svc.delete_vp_session(session_id) {
            Ok(true) => ActionResult::ok(),
            Ok(false) => {
                ActionResult::err("not_found", format!("VP session not found: {session_id}"))
            }
            Err(e) => ActionResult::err(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_sync_vp_oj(&self, session_id: &str) -> JsonReportResultJs {
        self.info_sync_vp_oj_with_host(
            session_id,
            Arc::new(UreqHttpClient::new()),
            Arc::clone(&self.credentials),
        )
    }

    pub fn info_sync_vp_oj_with_host(
        &self,
        session_id: &str,
        http_client: Arc<dyn HttpClient>,
        credentials: Arc<dyn CredentialStore>,
    ) -> JsonReportResultJs {
        let (dir, mut svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        let pm = PluginManager::new(dir);
        match sync_vp_oj_with_host(&pm, &mut svc, session_id, http_client, credentials) {
            Ok(report) => ok_json(&report),
            Err(e) => err_json(info_err_code(&e), e.to_string()),
        }
    }

    pub fn info_sync_vp_to_training(&self, session_id: &str) -> JsonReportResultJs {
        let ws = {
            let core = self.core.lock().unwrap();
            core.workspace.clone()
        };
        let Some(ws) = ws else {
            return err_json(
                "no_workspace",
                "no workspace is open; open a workspace before syncing VP to training logs",
            );
        };
        let (_, svc) = match self.open_info_service() {
            Ok(pair) => pair,
            Err((code, msg)) => return err_json(code, msg),
        };
        match sync_vp_to_training_workspace(&svc, &ws, session_id) {
            Ok(report) => {
                self.revision.fetch_add(1, Ordering::AcqRel);
                ok_json(&report)
            }
            Err((code, msg)) => err_json(code, msg),
        }
    }
}

fn default_true() -> bool {
    true
}

/// JSON input DTO for starting a local VP session.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VpStartInput {
    pub contest_id: String,
    pub team_name: String,
    #[serde(default = "default_true")]
    pub apply_freeze: bool,
    #[serde(default)]
    pub rule_set: Option<String>,
    #[serde(default)]
    pub oj_bindings: Vec<VpOjBinding>,
}

/// JSON patch DTO for updating VP session settings.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VpSettingsPatch {
    #[serde(default)]
    pub apply_freeze: Option<bool>,
    #[serde(default)]
    pub rule_set: Option<String>,
    #[serde(default)]
    pub oj_bindings: Option<Vec<VpOjBinding>>,
}

/// JSON input DTO for manually adding a VP run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VpAddRunInput {
    #[serde(default)]
    pub problem_index: Option<usize>,
    #[serde(default)]
    pub problem_label: Option<String>,
    pub timestamp_seconds: u64,
    pub status: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub external_run_id: Option<String>,
}

/// JSON patch DTO for updating an existing VP run.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VpUpdateRunPatch {
    #[serde(default)]
    pub problem_index: Option<usize>,
    #[serde(default)]
    pub timestamp_seconds: Option<u64>,
    #[serde(default)]
    pub status: Option<String>,
}

/// Report returned by `info_sync_vp_oj`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VpOjSyncReport {
    pub session_id: String,
    pub fetched: usize,
    pub inserted: usize,
    pub skipped: usize,
    pub warnings: Vec<String>,
}

/// Report returned by `info_sync_vp_to_training`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VpTrainingSyncReport {
    pub session_id: String,
    pub workspace: String,
    pub entries_appended: usize,
    pub ac_count: usize,
    pub attempted_count: usize,
    pub todo_count: usize,
}

/// Ensures full `BoardContestData` (`meta + teams + runs`) is cached locally, lazily fetching
/// either via native protocol parsers (`srk` / `xcpcio` / `clics`) or `PluginManager::fetch_board_contest`.
pub fn ensure_board_contest_data_loaded_with_host(
    pm: &PluginManager,
    svc: &InfoService,
    contest_id: &str,
    force_fetch: bool,
    http_client: Arc<dyn HttpClient>,
    credentials: Arc<dyn CredentialStore>,
) -> Result<BoardContestData, InfoError> {
    let summary = svc
        .get_board_contest_meta(contest_id)?
        .ok_or_else(|| InfoError::NotFound(format!("board contest not found: {contest_id}")))?;

    if !force_fetch
        && summary.is_cached
        && let Ok(cached) = svc.load_board_contest_data(contest_id, false)
    {
        return Ok(cached);
    }

    let source = svc
        .get_source(&summary.source_id)?
        .ok_or_else(|| InfoError::NotFound(format!("source not found: {}", summary.source_id)))?;

    if source.kind != SourceKind::PluginBoard {
        return svc.load_board_contest_data(contest_id, force_fetch);
    }

    let contest_key = contest_id
        .split_once("::")
        .map(|(_, k)| k)
        .unwrap_or(contest_id);

    // If the plugin index provided a direct open-protocol `data_url` + `protocol` (`srk|xcpcio|clics`),
    // fetch and parse with Core's native open-protocol parser, then cache via `ingest_plugin_board_data`.
    if let Some(data_url) = summary
        .meta
        .data_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        && let Some(proto) = summary
            .meta
            .extra
            .get("protocol")
            .and_then(Value::as_str)
            .map(|s| s.trim().to_ascii_lowercase())
        && matches!(proto.as_str(), "srk" | "xcpcio" | "clics")
    {
        let fetcher = HttpFetcher::new();
        let mut data = match proto.as_str() {
            "srk" => {
                let opts = FetchOptions {
                    etag: None,
                    last_modified: None,
                    max_bytes: MAX_BOARD_BYTES,
                };
                let body = match fetcher.fetch(data_url, &opts)? {
                    FetchOutcome::Ok { body, .. } => body,
                    FetchOutcome::NotModified { .. } => {
                        return Err(InfoError::Http(format!(
                            "unexpected 304 for SRK fetch {data_url}"
                        )));
                    }
                };
                parse_srk_bytes(&body, &source.id, Some(contest_key))?
            }
            "xcpcio" => fetch_xcpcio_contest_remote(&fetcher, data_url, &source.id, contest_key)?,
            "clics" => fetch_clics_contest_remote(&fetcher, data_url, &source.id)?,
            _ => unreachable!(),
        };
        data.meta.id = summary.id.clone();
        data.meta.source_id = summary.source_id.clone();
        data.meta.data_url = Some(data_url.to_owned());
        if data.meta.year.is_none() {
            data.meta.year = summary.meta.year;
        }
        if data.meta.category.is_none() {
            data.meta.category = summary.meta.category.clone();
        }
        for (k, v) in &summary.meta.extra {
            data.meta
                .extra
                .entry(k.clone())
                .or_insert_with(|| v.clone());
        }
        data.meta.ensure_problem_labels();
        svc.ingest_plugin_board_data(&data)?;
        return Ok(data);
    }

    // Otherwise invoke the plugin's `fetchBoardContest` export inside the QuickJS sandbox.
    let (pid, board_source_id) = parse_plugin_source_id(&source.id).ok_or_else(|| {
        InfoError::InvalidSource(format!("invalid plugin board source id: {}", source.id))
    })?;
    let ctx = PluginBoardContestContext {
        board_source_id: board_source_id.to_owned(),
        contest_id: contest_key.to_owned(),
    };
    let plugin_data = pm
        .fetch_board_contest_with_host(pid, &ctx, http_client, credentials)
        .map_err(|e| InfoError::Parse(format!("plugin fetchBoardContest failed: {e}")))?;
    let data =
        plugin_board_contest_to_data(&source.id, &summary.id, Some(&summary.meta), &plugin_data);
    svc.ingest_plugin_board_data(&data)?;
    Ok(data)
}

/// Fetches submissions from 1–3 bound `oj_source` plugins for a VP session, filters by
/// `external_contest_id` and VP time window, maps problem labels & verdicts, and merges with dedup.
pub fn sync_vp_oj_with_host(
    pm: &PluginManager,
    svc: &mut InfoService,
    session_id: &str,
    http_client: Arc<dyn HttpClient>,
    credentials: Arc<dyn CredentialStore>,
) -> Result<VpOjSyncReport, InfoError> {
    let session = svc
        .get_vp_session(session_id)?
        .ok_or_else(|| InfoError::NotFound(format!("VP session not found: {session_id}")))?;
    let summary = svc
        .get_board_contest_meta(&session.contest_id)?
        .ok_or_else(|| {
            InfoError::NotFound(format!("board contest not found: {}", session.contest_id))
        })?;
    let mut meta = summary.meta;
    meta.ensure_problem_labels();

    if session.oj_bindings.is_empty() {
        return Ok(VpOjSyncReport {
            session_id: session.id,
            fetched: 0,
            inserted: 0,
            skipped: 0,
            warnings: vec!["no OJ bindings configured for this VP session".to_owned()],
        });
    }

    let mut fetched = 0usize;
    let mut all_inputs: Vec<VpRunInput> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    for binding in session.oj_bindings.iter().take(MAX_VP_OJ_BINDINGS) {
        let platform = binding.platform.trim();
        let handle = binding.handle.trim();
        let ext_cid = binding.external_contest_id.trim();
        if platform.is_empty() || handle.is_empty() || ext_cid.is_empty() {
            warnings.push(format!(
                "skipped incomplete OJ binding (platform='{platform}', handle='{handle}', contest='{ext_cid}')"
            ));
            continue;
        }

        let loaded = match pm.load_plugin(platform) {
            Ok(l) => l,
            Err(e) => {
                warnings.push(format!("{platform}/{handle}: {e}"));
                continue;
            }
        };
        if !loaded
            .info
            .manifest
            .has_capability(PluginCapability::OjSource)
        {
            warnings.push(format!(
                "{platform}/{handle}: plugin does not declare oj_source capability"
            ));
            continue;
        }
        let kv = match pm.kv_store(platform) {
            Ok(store) => Arc::new(store),
            Err(e) => {
                warnings.push(format!("{platform}/{handle}: kv store error: {e}"));
                continue;
            }
        };
        let host_ctx = HostContext {
            manifest: loaded.info.manifest.clone(),
            http_client: Arc::clone(&http_client),
            credentials: Arc::clone(&credentials),
            kv,
            workspace: None,
            workspace_writer: None,
            limits: SandboxLimits {
                timeout: Duration::from_secs(60),
                ..SandboxLimits::default()
            },
        };
        let client = OjPluginClient::new(&loaded.entry_source, &host_ctx);
        match client.supports("syncSubmissions") {
            Ok(true) => {}
            Ok(false) => {
                warnings.push(format!(
                    "{platform}/{handle}: plugin does not export syncSubmissions"
                ));
                continue;
            }
            Err(e) => {
                warnings.push(format!("{platform}/{handle}: {e}"));
                continue;
            }
        }

        let oj_ctx = OjContext {
            handle: handle.to_owned(),
        };
        let batch = match client.sync_submissions(&oj_ctx, None) {
            Ok(b) => b,
            Err(e) => {
                warnings.push(format!("{platform}/{handle}: syncSubmissions failed: {e}"));
                continue;
            }
        };
        if batch.needs_login {
            let reason = batch.status_reason.as_deref().unwrap_or("login_required");
            warnings.push(format!("{platform}/{handle}: {reason}"));
        }

        let ext_cid_lower = ext_cid.to_ascii_lowercase();
        let source_tag = format!("oj:{platform}:{handle}");

        for sub in &batch.submissions {
            // 1. Match external_contest_id
            let matches_contest = match sub.contest_id.as_deref().map(str::trim) {
                Some(cid) if !cid.is_empty() => cid.eq_ignore_ascii_case(ext_cid),
                _ => sub
                    .problem_key
                    .trim()
                    .to_ascii_lowercase()
                    .starts_with(&ext_cid_lower),
            };
            if !matches_contest {
                continue;
            }

            // 2. Filter by VP time window
            if sub.submitted_at < session.started_at {
                continue;
            }
            if let Some(ended_at) = session.ended_at
                && sub.submitted_at > ended_at
            {
                continue;
            }

            // 3. Map problem label/index to contest meta.problem_labels
            let problem_index = sub
                .problem_index
                .as_deref()
                .and_then(|lbl| meta.resolve_problem_index(lbl))
                .or_else(|| {
                    let key_trimmed = sub.problem_key.trim();
                    let lower_key = key_trimmed.to_ascii_lowercase();
                    if lower_key.starts_with(&ext_cid_lower) {
                        let suffix = key_trimmed[ext_cid.len()..]
                            .trim_start_matches(['-', '_', '/', ':', ' ']);
                        meta.resolve_problem_index(suffix)
                    } else {
                        None
                    }
                })
                .or_else(|| meta.resolve_problem_index(&sub.problem_key));

            let Some(problem_index) = problem_index else {
                warnings.push(format!(
                    "{platform}/{handle}: could not map problem '{}' (index={:?}) to contest labels",
                    sub.problem_key, sub.problem_index
                ));
                continue;
            };

            fetched += 1;
            let timestamp_seconds = (sub.submitted_at - session.started_at) as u64;
            let status = BoardRunStatus::parse_lenient(&sub.verdict);
            all_inputs.push(VpRunInput {
                problem_index,
                timestamp_seconds,
                status,
                source: source_tag.clone(),
                external_run_id: Some(sub.submission_id.clone()),
            });
        }
    }

    let (inserted, skipped) = if all_inputs.is_empty() {
        (0, 0)
    } else {
        svc.merge_vp_oj_runs(session_id, &all_inputs)?
    };

    Ok(VpOjSyncReport {
        session_id: session.id,
        fetched,
        inserted,
        skipped,
        warnings,
    })
}

/// Atomically appends a VP session's AC, attempted, and top recommended upsolve problems to the
/// given workspace's `training/logs.jsonl`, respecting read-only mode, and marks the VP session
/// as synced to that workspace.
pub fn sync_vp_to_training_workspace(
    svc: &InfoService,
    ws: &Workspace,
    session_id: &str,
) -> Result<VpTrainingSyncReport, (String, String)> {
    if ws.is_read_only() {
        return Err((
            "read_only".to_owned(),
            "workspace is read-only; cannot sync VP results to training/logs.jsonl".to_owned(),
        ));
    }

    let session = svc
        .get_vp_session(session_id)
        .map_err(|e| (info_err_code(&e).to_owned(), e.to_string()))?
        .ok_or_else(|| {
            (
                "not_found".to_owned(),
                format!("VP session not found: {session_id}"),
            )
        })?;
    let runs = svc
        .list_vp_runs(session_id)
        .map_err(|e| (info_err_code(&e).to_owned(), e.to_string()))?;
    let summary = svc
        .get_board_contest_meta(&session.contest_id)
        .map_err(|e| (info_err_code(&e).to_owned(), e.to_string()))?;
    let mut meta = summary.as_ref().map(|s| s.meta.clone());
    if let Some(ref mut m) = meta {
        m.ensure_problem_labels();
    }

    let label_for = |idx: usize| -> String {
        meta.as_ref()
            .and_then(|m| m.problem_labels.get(idx).cloned())
            .unwrap_or_else(|| default_problem_label(idx))
    };
    let contest_url = meta
        .as_ref()
        .and_then(|m| m.extra.get("url"))
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);

    // Aggregate per-problem VP runs
    let mut ac_first_sec: BTreeMap<usize, u64> = BTreeMap::new();
    let mut attempt_counts: BTreeMap<usize, u32> = BTreeMap::new();
    for run in &runs {
        *attempt_counts.entry(run.problem_index).or_insert(0) += 1;
        if run.status.is_accepted() {
            ac_first_sec
                .entry(run.problem_index)
                .and_modify(|prev| {
                    if run.timestamp_seconds < *prev {
                        *prev = run.timestamp_seconds;
                    }
                })
                .or_insert(run.timestamp_seconds);
        }
    }

    let now_ts = now_rfc3339_utc();
    let mut entries: Vec<TrainingLogEntry> = Vec::new();
    let mut ac_count = 0usize;
    let mut attempted_count = 0usize;
    let mut todo_count = 0usize;

    // 1. AC problems
    for (&prob_idx, &sec) in &ac_first_sec {
        let label = label_for(prob_idx);
        entries.push(TrainingLogEntry {
            at: now_ts.clone(),
            problem_id: None,
            source: None,
            status: TrainingLogStatus::Ac,
            title: Some(format!("{} - Problem {label}", session.contest_title)),
            url: contest_url.clone(),
            platform: Some("vp".to_owned()),
            rating: None,
            tags: vec!["vp".to_owned()],
            note: Some(format!(
                "VP {} ({}) AC at {}m",
                session.team_name,
                session.id,
                sec / 60
            )),
        });
        ac_count += 1;
    }

    // 2. Attempted but unsolved problems
    for (&prob_idx, &tries) in &attempt_counts {
        if ac_first_sec.contains_key(&prob_idx) {
            continue;
        }
        let label = label_for(prob_idx);
        entries.push(TrainingLogEntry {
            at: now_ts.clone(),
            problem_id: None,
            source: None,
            status: TrainingLogStatus::Attempted,
            title: Some(format!("{} - Problem {label}", session.contest_title)),
            url: contest_url.clone(),
            platform: Some("vp".to_owned()),
            rating: None,
            tags: vec!["vp".to_owned(), "upsolve".to_owned()],
            note: Some(format!(
                "VP {} ({}) attempted ({tries} tries)",
                session.team_name, session.id
            )),
        });
        attempted_count += 1;
    }

    // 3. Top unattempted recommended upsolve problems (when contest data is cached locally)
    if summary.as_ref().is_some_and(|s| s.is_cached)
        && let Ok(standings) = svc.compute_vp_standings(session_id, None, None, None)
    {
        for rec in standings
            .upsolve_recommendations
            .iter()
            .filter(|r| {
                !ac_first_sec.contains_key(&r.problem_index)
                    && !attempt_counts.contains_key(&r.problem_index)
                    && r.solve_rate > 0.0
            })
            .take(3)
        {
            entries.push(TrainingLogEntry {
                at: now_ts.clone(),
                problem_id: None,
                source: None,
                status: TrainingLogStatus::Todo,
                title: Some(format!(
                    "{} - Problem {}",
                    session.contest_title, rec.problem_label
                )),
                url: contest_url.clone(),
                platform: Some("vp".to_owned()),
                rating: None,
                tags: vec!["vp".to_owned(), "upsolve".to_owned()],
                note: Some(format!(
                    "VP {} ({}) recommended upsolve ({:.0}% solve rate)",
                    session.team_name,
                    session.id,
                    rec.solve_rate * 100.0
                )),
            });
            todo_count += 1;
        }
    }

    for entry in &entries {
        ws.append_training_log(entry)
            .map_err(|e| (e.code().to_owned(), e.to_string()))?;
    }

    let ws_id = ws.root().display().to_string();
    svc.mark_vp_synced_workspace(session_id, &ws_id)
        .map_err(|e| (info_err_code(&e).to_owned(), e.to_string()))?;

    Ok(VpTrainingSyncReport {
        session_id: session.id,
        workspace: ws_id,
        entries_appended: entries.len(),
        ac_count,
        attempted_count,
        todo_count,
    })
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    use serde_json::Value;
    use xcpc_plugin::{MemoryCredentialStore, MockHttpClient};

    use crate::AppController;

    fn temp_dir(prefix: &str) -> std::path::PathBuf {
        let unique = format!(
            "{prefix}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn spawn_single_http_server(
        body: &'static str,
        content_type: &'static str,
    ) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        });
        (format!("http://127.0.0.1:{}/", addr.port()), handle)
    }

    #[test]
    fn workspace_info_feature_flag_defaults_true_and_respects_false() {
        let ws_dir = temp_dir("xcpc-app-info-flag-ws");
        let data_dir = temp_dir("xcpc-app-info-flag-data");
        xcpc_storage::init_workspace(&ws_dir).unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));
        let ws = xcpc_storage::Workspace::open(&ws_dir, false).unwrap();
        let info = ctrl.switch(ws);
        assert!(info.info_enabled);

        let ws2 = xcpc_storage::Workspace::open(&ws_dir, false).unwrap();
        ws2.set_info_enabled(false).unwrap();
        let ws3 = xcpc_storage::Workspace::open(&ws_dir, false).unwrap();
        let info2 = ctrl.switch(ws3);
        assert!(!info2.info_enabled);

        let _ = std::fs::remove_dir_all(&ws_dir);
        let _ = std::fs::remove_dir_all(&data_dir);
    }

    #[test]
    fn plugin_lifecycle_sync_declarative_nav_and_declarative_feed() {
        let data_dir = temp_dir("xcpc-app-info-decl-data");
        let plugin_src = temp_dir("xcpc-app-info-decl-plugin");
        let (url, server) = spawn_single_http_server(
            r#"<html><body><table><tbody><tr><td><a href="/news/1">CCPC Final Notice</a></td><td>2026-11-01</td><td>Official notice</td></tr></tbody></table></body></html>"#,
            "text/html; charset=utf-8",
        );

        std::fs::create_dir_all(plugin_src.join("nav")).unwrap();
        std::fs::create_dir_all(plugin_src.join("feeds")).unwrap();
        std::fs::write(
            plugin_src.join("manifest.toml"),
            r#"
id = "decl-info-pack"
name = "Declarative Info Pack"
version = "1.0.0"
capabilities = ["info_source"]

[[nav_packs]]
id = "starter"
name = { zh = "常用入口", en = "Starter Links" }
entry = "nav/starter.toml"

[[declarative_feeds]]
id = "ccpc-news"
name = { zh = "CCPC 公告", en = "CCPC News" }
entry = "feeds/ccpc.toml"
"#,
        )
        .unwrap();
        std::fs::write(
            plugin_src.join("nav/starter.toml"),
            r#"
schema_version = 1
name = "Starter"

[[categories]]
id = "oj"
name = { zh = "评测平台", en = "Online Judges" }
order = 1

[[entries]]
id = "cf"
category = "oj"
title = "Codeforces"
url = "https://codeforces.com"
description = "CP platform"
tags = ["contest"]
"#,
        )
        .unwrap();
        std::fs::write(
            plugin_src.join("feeds/ccpc.toml"),
            format!(
                r#"
schema_version = 1
id = "ccpc-news"
name = "CCPC News"
url = "{url}"
mode = "html"
ttl_seconds = 3600

[extract]
item_selector = "table tbody tr"
title = "td:nth-child(1) a"
url = "td:nth-child(1) a@href"
published_at = "td:nth-child(2)"
summary = "td:nth-child(3)"
"#
            ),
        )
        .unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));
        let install = ctrl.state.install_plugin_from_path(&plugin_src, false);
        assert!(install.ok, "install failed: {:?}", install.error);

        // Declarative nav pack & declarative feed should be auto-registered & enabled (no pending_trust).
        let sources_res = ctrl.info_list_sources(None, false);
        assert!(sources_res.ok, "{:?}", sources_res.error);
        let sources: Vec<Value> =
            serde_json::from_str(sources_res.report_json.as_deref().unwrap()).unwrap();
        assert!(sources.iter().any(|s| {
            s["id"] == "plugin:decl-info-pack/starter"
                && s["kind"] == "plugin_nav"
                && s["enabled"] == true
        }));
        assert!(sources.iter().any(|s| {
            s["id"] == "plugin:decl-info-pack/ccpc-news"
                && s["kind"] == "declarative_feed"
                && s["enabled"] == true
        }));

        // Nav entries from declarative nav pack are immediately available.
        let nav_res = ctrl.info_list_nav(None, None, false);
        assert!(nav_res.ok);
        let nav: Value = serde_json::from_str(nav_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(nav["categories"][0]["entries"][0]["title"], "Codeforces");

        // Sync declarative feed against loopback HTTP server.
        let sync_res = ctrl.info_sync(Some("plugin:decl-info-pack/ccpc-news".to_owned()), true);
        assert!(sync_res.ok, "{:?}", sync_res.error);
        let results: Vec<Value> =
            serde_json::from_str(sync_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(results[0]["status"], "updated");
        assert_eq!(results[0]["items_upserted"], 1);
        let _ = server.join();

        let items_res =
            ctrl.info_list_items(None, false, false, Some("CCPC".to_owned()), None, None);
        assert!(items_res.ok);
        let items: Vec<Value> =
            serde_json::from_str(items_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["title"], "CCPC Final Notice");

        // Disabling plugin marks its info sources as enabled = false.
        let dis = ctrl.state.set_plugin_enabled("decl-info-pack", false);
        assert!(dis.ok);
        let after_dis: Vec<Value> = serde_json::from_str(
            ctrl.info_list_sources(None, false)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert!(
            after_dis
                .iter()
                .filter(|s| s["plugin_id"] == "decl-info-pack")
                .all(|s| s["enabled"] == false)
        );

        // Uninstalling cleans up plugin sources.
        let uninst = ctrl.uninstall_plugin("decl-info-pack".to_owned());
        assert!(uninst.ok);
        let after_uninst: Vec<Value> = serde_json::from_str(
            ctrl.info_list_sources(None, false)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert!(
            after_uninst
                .iter()
                .all(|s| s["plugin_id"] != "decl-info-pack")
        );

        let _ = std::fs::remove_dir_all(&data_dir);
        let _ = std::fs::remove_dir_all(&plugin_src);
    }

    #[test]
    fn plugin_lifecycle_sync_dynamic_quickjs_feed_and_nav() {
        let data_dir = temp_dir("xcpc-app-info-dyn-data");
        let plugin_src = temp_dir("xcpc-app-info-dyn-plugin");

        std::fs::write(
            plugin_src.join("manifest.toml"),
            r#"
id = "dyn-info-plugin"
name = "Dynamic Info Plugin"
version = "1.0.0"
entry = "index.js"
capabilities = ["info_source"]
nav_dynamic = true

[permissions]
domains = ["example.com"]

[[info_feeds]]
id = "updates"
name = { zh = "动态更新", en = "Updates" }
ttl_seconds = 600
"#,
        )
        .unwrap();
        std::fs::write(
            plugin_src.join("index.js"),
            r#"
function fetchInfoFeed(ctx) {
  return {
    items: [
      {
        id: "post-1",
        title: "ICPC World Finals Announcement",
        url: "https://example.com/posts/1",
        author: "ICPC",
        published_at: 1730000000,
        summary: "Short summary",
        content: "<p>Hello <b>World</b></p>",
        content_format: "html",
        tags: ["icpc", "finals"]
      }
    ]
  };
}

function fetchInfoNav() {
  return {
    categories: [{ id: "tools", name: { zh: "工具", en: "Tools" }, order: 1 }],
    entries: [
      {
        id: "board",
        category: "tools",
        title: "XCPC Board",
        url: "https://board.xcpcio.com",
        description: "Live scoreboard",
        tags: ["board"]
      }
    ]
  };
}

module.exports = { fetchInfoFeed, fetchInfoNav };
"#,
        )
        .unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));
        let install = ctrl.state.install_plugin_from_path(&plugin_src, false);
        assert!(install.ok, "install failed: {:?}", install.error);

        // Plugin declares domains => pending_trust = true => sources are disabled until trusted.
        let before_trust: Vec<Value> = serde_json::from_str(
            ctrl.info_list_sources(None, false)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert!(
            before_trust
                .iter()
                .filter(|s| s["plugin_id"] == "dyn-info-plugin")
                .all(|s| s["enabled"] == false)
        );

        // Trust plugin => sources become enabled.
        let trust = ctrl.state.trust_plugin("dyn-info-plugin");
        assert!(trust.ok, "{:?}", trust.error);

        let sync_res = ctrl.state.info_sync_with_host(
            None,
            true,
            Arc::new(MockHttpClient::new(|_| {
                Err(xcpc_plugin::PluginError::InvalidArgument(
                    "no network expected".to_owned(),
                ))
            })),
            Arc::new(MemoryCredentialStore::default()),
        );
        assert!(sync_res.ok, "{:?}", sync_res.error);

        let items: Vec<Value> = serde_json::from_str(
            ctrl.info_list_items(None, true, false, None, None, None)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(items.len(), 1);
        let item_id = items[0]["id"].as_str().unwrap().to_owned();

        // Star item, mark read, read full detail.
        let star_res = ctrl.info_toggle_item_star(item_id.clone());
        assert!(star_res.ok);
        let star_val: Value =
            serde_json::from_str(star_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(star_val["is_starred"], true);

        assert!(ctrl.info_mark_item_read(item_id.clone(), true).ok);
        let detail: Value = serde_json::from_str(
            ctrl.info_get_item(item_id.clone())
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(detail["is_read"], true);
        assert_eq!(detail["is_starred"], true);
        assert!(detail["content_md"].as_str().unwrap().contains("**World**"));

        // Dynamic nav entries should be ingested.
        let nav: Value = serde_json::from_str(
            ctrl.info_list_nav(None, None, false)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(nav["categories"][0]["entries"][0]["title"], "XCPC Board");

        // Custom nav & pin/unpin + OPML roundtrip.
        let custom_res = ctrl.info_add_custom_nav(
            serde_json::json!({
                "title": "My Blog",
                "url": "https://blog.example.com",
                "description": "Notes",
                "tags": ["blog"]
            })
            .to_string(),
        );
        assert!(custom_res.ok, "{:?}", custom_res.error);
        let custom: Value =
            serde_json::from_str(custom_res.report_json.as_deref().unwrap()).unwrap();
        let custom_id = custom["id"].as_str().unwrap().to_owned();
        assert!(ctrl.info_pin_nav(custom_id.clone()).ok);
        let pinned_nav: Value = serde_json::from_str(
            ctrl.info_list_nav(None, None, true)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(pinned_nav["pinned"].as_array().unwrap().len(), 1);

        // Update custom nav to add copy_value/meta/note/detail and clear url.
        let updated_res = ctrl.info_update_custom_nav(
            custom_id.clone(),
            serde_json::json!({
                "url": null,
                "copy_value": "123456789",
                "copy_label": "QQ 群",
                "meta": "2026 赛季",
                "note": "验证：学校+姓名",
                "detail": "赛前通知群"
            })
            .to_string(),
        );
        assert!(updated_res.ok, "{:?}", updated_res.error);
        let updated: Value =
            serde_json::from_str(updated_res.report_json.as_deref().unwrap()).unwrap();
        assert!(updated.get("url").is_none());
        assert_eq!(updated["copy_value"], "123456789");
        assert_eq!(updated["meta"], "2026 赛季");

        assert!(ctrl.info_unpin_nav(custom_id.clone()).ok);
        assert!(ctrl.info_remove_custom_nav(custom_id).ok);

        let opml_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <body>
    <outline text="Codeforces Blog" type="rss" xmlUrl="https://codeforces.com/rss" />
  </body>
</opml>"#;
        let imp = ctrl.info_import_opml(opml_xml.to_owned());
        assert!(imp.ok, "{:?}", imp.error);
        let exp = ctrl.info_export_opml(None);
        assert!(exp.ok);
        assert!(
            exp.markdown
                .as_deref()
                .unwrap()
                .contains("https://codeforces.com/rss")
        );

        let _ = std::fs::remove_dir_all(&data_dir);
        let _ = std::fs::remove_dir_all(&plugin_src);
    }

    #[test]
    fn plugin_table_nav_pack_preserves_layout_column_labels_and_copy_fields() {
        let data_dir = temp_dir("xcpc-app-info-table-data");
        let plugin_src = temp_dir("xcpc-app-info-table-plugin");

        std::fs::create_dir_all(plugin_src.join("nav")).unwrap();
        std::fs::write(
            plugin_src.join("manifest.toml"),
            r#"
id = "table-dir-pack"
name = "Table Directory Pack"
version = "1.0.0"
capabilities = ["info_source"]

[[nav_packs]]
id = "groups"
name = { zh = "赛事交流群", en = "Contest Groups" }
entry = "nav/groups.toml"
"#,
        )
        .unwrap();
        std::fs::write(
            plugin_src.join("nav/groups.toml"),
            r#"
schema_version = 1
name = "Contest Groups"

[[categories]]
id = "contest-groups"
name = { zh = "赛事通知群", en = "Contest Groups" }
order = 1
layout = "table"

[categories.column_labels]
copy = { zh = "群号", en = "Group ID" }
meta = { zh = "赛季", en = "Season" }
note = { zh = "加群备注", en = "Join Note" }

[[entries]]
id = "icpc-nanjing-2026"
category = "contest-groups"
title = "ICPC 南京站选手群"
copy_value = "987654321"
copy_label = { zh = "QQ 群", en = "QQ" }
meta = { zh = "2026 秋季", en = "2026 Fall" }
note = { zh = "学校+队名", en = "School + Team" }
detail = { zh = "用于发布热身赛与正式赛通知", en = "Official contest announcements" }
tags = ["icpc", "qq"]
"#,
        )
        .unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));
        let install = ctrl.state.install_plugin_from_path(&plugin_src, false);
        assert!(install.ok, "install failed: {:?}", install.error);

        let nav_res = ctrl.info_list_nav(None, Some("987654321".to_owned()), false);
        assert!(nav_res.ok, "{:?}", nav_res.error);
        let nav: Value = serde_json::from_str(nav_res.report_json.as_deref().unwrap()).unwrap();
        let cat = &nav["categories"][0];
        assert_eq!(cat["layout"], "table");
        assert_eq!(cat["column_labels"]["copy"]["zh"], "群号");
        assert_eq!(cat["column_labels"]["meta"]["en"], "Season");
        let entry = &cat["entries"][0];
        assert_eq!(entry["title"], "ICPC 南京站选手群");
        assert!(entry.get("url").is_none());
        assert_eq!(entry["copy_value"], "987654321");
        assert_eq!(entry["copy_label"]["zh"], "QQ 群");
        assert_eq!(entry["meta"]["zh"], "2026 秋季");
        assert_eq!(entry["note"]["zh"], "学校+队名");
        assert_eq!(entry["detail"]["zh"], "用于发布热身赛与正式赛通知");

        // Search by meta should also match.
        let by_meta: Value = serde_json::from_str(
            ctrl.info_list_nav(None, Some("2026 秋季".to_owned()), false)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(
            by_meta["categories"][0]["entries"]
                .as_array()
                .unwrap()
                .len(),
            1
        );

        let _ = std::fs::remove_dir_all(&data_dir);
        let _ = std::fs::remove_dir_all(&plugin_src);
    }

    const SAMPLE_SRK_JSON: &str = r#"{
  "type": "general",
  "version": "0.3.14",
  "contest": {
    "title": { "zh-CN": "2026 ICPC 测试赛站", "en": "2026 ICPC Test Regional" },
    "startAt": "2026-05-01T01:00:00Z",
    "duration": [5, "h"],
    "frozenDuration": [1, "h"]
  },
  "problems": [
    { "alias": "A" },
    { "alias": "B" },
    { "alias": "C" }
  ],
  "series": [
    {
      "title": "All",
      "segments": [
        { "title": "Gold", "count": 1, "style": "gold" },
        { "title": "Silver", "count": 1, "style": "silver" },
        { "title": "Bronze", "count": 1, "style": "bronze" }
      ]
    }
  ],
  "rows": [
    {
      "user": { "id": "t1", "name": "Alpha", "organization": "Tsinghua" },
      "score": { "value": 3, "time": [120, "min"] },
      "statuses": [
        { "result": "FB", "time": [10, "min"], "tries": 1 },
        { "result": "AC", "time": [40, "min"], "tries": 2 },
        { "result": "AC", "time": [50, "min"], "tries": 1 }
      ]
    },
    {
      "user": { "id": "t2", "name": "Beta", "organization": "Peking" },
      "score": { "value": 2, "time": [90, "min"] },
      "statuses": [
        { "result": "AC", "time": [20, "min"], "tries": 1 },
        { "result": "AC", "time": [70, "min"], "tries": 1 },
        { "result": "RJ", "tries": 2 }
      ]
    },
    {
      "user": { "id": "t3", "name": "Gamma", "organization": "Fudan" },
      "score": { "value": 1, "time": [30, "min"] },
      "statuses": [
        { "result": "AC", "time": [30, "min"], "tries": 1 },
        { "result": null },
        { "result": null }
      ]
    }
  ]
}"#;

    #[test]
    fn board_plugin_sync_lazy_load_and_native_sources() {
        let data_dir = temp_dir("xcpc-app-board-plugin-data");
        let plugin_src = temp_dir("xcpc-app-board-plugin-src");
        let srk_file = data_dir.join("local-test.srk.json");
        std::fs::write(&srk_file, SAMPLE_SRK_JSON).unwrap();

        let (srk_url, srk_server) =
            spawn_single_http_server(SAMPLE_SRK_JSON, "application/json; charset=utf-8");

        std::fs::write(
            plugin_src.join("manifest.toml"),
            r#"
id = "mock-board-index"
name = "Mock Board Index"
version = "1.0.0"
entry = "index.js"
capabilities = ["info_source"]

[permissions]
domains = ["example.com"]

[[board_sources]]
id = "boards"
name = { zh = "测试榜单", en = "Test Boards" }
"#,
        )
        .unwrap();
        std::fs::write(
            plugin_src.join("index.js"),
            format!(
                r#"
function fetchBoardIndex(ctx) {{
  return {{
    contests: [
      {{
        id: "srk-remote-1",
        title: "Remote SRK Contest",
        year: 2026,
        category: "icpc",
        problem_count: 3,
        protocol: "srk",
        data_url: "{srk_url}"
      }},
      {{
        id: "plugin-custom-1",
        title: "Plugin Custom Contest",
        year: 2025,
        category: "ccpc",
        problem_count: 2,
        protocol: "plugin"
      }}
    ]
  }};
}}

function fetchBoardContest(ctx) {{
  return {{
    meta: {{
      id: ctx.contestId,
      title: "Plugin Custom Contest",
      year: 2025,
      category: "ccpc",
      duration_seconds: 18000,
      frozen_seconds: 3600,
      problem_count: 2,
      problem_labels: ["A", "B"],
      penalty_minutes: 20,
      medals: {{ gold: 1, silver: 1, bronze: 0 }},
      groups: [{{ id: "official", name: "Official" }}]
    }},
    teams: [
      {{ team_id: "p1", name: "PluginTeamA", organization: "ZJU", members: ["u1"], groups: ["official"] }},
      {{ team_id: "p2", name: "PluginTeamB", organization: "SJTU", members: ["u2"], groups: ["official"] }}
    ],
    runs: [
      {{ run_id: "r1", team_id: "p1", problem_index: 0, timestamp_seconds: 600, status: "AC" }},
      {{ run_id: "r2", team_id: "p1", problem_index: 1, timestamp_seconds: 1800, status: "AC" }},
      {{ run_id: "r3", team_id: "p2", problem_index: 0, timestamp_seconds: 1200, status: "AC" }}
    ]
  }};
}}

module.exports = {{ fetchBoardIndex, fetchBoardContest }};
"#
            ),
        )
        .unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));

        // 1. Native add-board auto-detection & explicit kind.
        let s1 = ctrl.info_add_board_source(
            "https://board.xcpcio.com/index/contest_list.json".to_owned(),
            None,
            Some("XCPCIO".to_owned()),
            None,
        );
        assert!(s1.ok, "{:?}", s1.error);
        let s1_val: Value = serde_json::from_str(s1.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(s1_val["kind"], "xcpcio_board");

        let s2 = ctrl.info_add_board_source(
            "https://domjudge.example.com/api/v4".to_owned(),
            None,
            None,
            None,
        );
        assert!(s2.ok, "{:?}", s2.error);
        let s2_val: Value = serde_json::from_str(s2.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(s2_val["kind"], "clics_board");

        let s3 = ctrl.info_add_board_source(
            "https://cdn.example.com/2026.srk.json".to_owned(),
            None,
            None,
            None,
        );
        assert!(s3.ok, "{:?}", s3.error);
        let s3_val: Value = serde_json::from_str(s3.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(s3_val["kind"], "srk_board");

        // 2. Local import + standings + timeline.
        let imp = ctrl.info_import_local_board(srk_file.to_str().unwrap().to_owned());
        assert!(imp.ok, "{:?}", imp.error);
        let imp_val: Value = serde_json::from_str(imp.report_json.as_deref().unwrap()).unwrap();
        let local_cid = imp_val["id"].as_str().unwrap().to_owned();
        assert_eq!(imp_val["is_cached"], true);

        let standings_res =
            ctrl.info_get_board_standings(local_cid.clone(), None, false, None, None, None, None);
        assert!(standings_res.ok, "{:?}", standings_res.error);
        let st: Value =
            serde_json::from_str(standings_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(st["total_teams"], 3);
        assert_eq!(st["rows"][0]["team_name"], "Alpha");

        let tl_res = ctrl.info_get_board_team_timeline(local_cid, "t1".to_owned(), None, false);
        assert!(tl_res.ok, "{:?}", tl_res.error);
        let tl: Vec<Value> = serde_json::from_str(tl_res.report_json.as_deref().unwrap()).unwrap();
        assert!(!tl.is_empty());

        // 3. Install & trust plugin board source, sync index, lazy-load both contests.
        assert!(ctrl.state.install_plugin_from_path(&plugin_src, false).ok);
        assert!(ctrl.state.trust_plugin("mock-board-index").ok);

        let sync_res = ctrl.state.info_sync_with_host(
            Some("plugin:mock-board-index/boards"),
            true,
            Arc::new(MockHttpClient::new(|_| {
                Err(xcpc_plugin::PluginError::InvalidArgument(
                    "no plugin network expected".to_owned(),
                ))
            })),
            Arc::new(MemoryCredentialStore::default()),
        );
        assert!(sync_res.ok, "{:?}", sync_res.error);

        let boards_res = ctrl.info_list_boards(
            Some("plugin:mock-board-index/boards".to_owned()),
            None,
            None,
            None,
            false,
            None,
            None,
        );
        assert!(boards_res.ok, "{:?}", boards_res.error);
        let boards: Vec<Value> =
            serde_json::from_str(boards_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(boards.len(), 2);
        assert!(boards.iter().all(|b| b["is_cached"] == false));

        // 3a. Lazy-load plugin-protocol contest via fetchBoardContest.
        let p_st_res = ctrl.state.info_get_board_standings_with_host(
            "plugin:mock-board-index/boards::plugin-custom-1",
            None,
            false,
            Some("ccpc2026"),
            None,
            None,
            None,
            Arc::new(MockHttpClient::new(|_| {
                Err(xcpc_plugin::PluginError::InvalidArgument(
                    "no network".to_owned(),
                ))
            })),
            Arc::new(MemoryCredentialStore::default()),
        );
        assert!(p_st_res.ok, "{:?}", p_st_res.error);
        let p_st: Value = serde_json::from_str(p_st_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(p_st["total_teams"], 2);
        assert_eq!(p_st["rows"][0]["team_name"], "PluginTeamA");
        assert_eq!(p_st["rule_set"], "ccpc2026");

        // 3b. Lazy-load SRK-protocol contest via direct loopback data_url.
        let srk_st_res = ctrl.info_get_board_standings(
            "plugin:mock-board-index/boards::srk-remote-1".to_owned(),
            None,
            false,
            None,
            None,
            None,
            None,
        );
        assert!(srk_st_res.ok, "{:?}", srk_st_res.error);
        let srk_st: Value =
            serde_json::from_str(srk_st_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(srk_st["total_teams"], 3);
        let _ = srk_server.join();

        // 4. Clear cache removes cached files.
        let cleared = ctrl.info_clear_board_cache();
        assert!(cleared.ok, "{:?}", cleared.error);
        let cleared_val: Value =
            serde_json::from_str(cleared.report_json.as_deref().unwrap()).unwrap();
        assert!(cleared_val["removed"].as_u64().unwrap() >= 3);

        let _ = std::fs::remove_dir_all(&data_dir);
        let _ = std::fs::remove_dir_all(&plugin_src);
    }

    #[test]
    fn vp_lifecycle_oj_sync_dedup_and_training_log_guards() {
        let data_dir = temp_dir("xcpc-app-vp-data");
        let ws_dir = temp_dir("xcpc-app-vp-ws");
        let oj_plugin_src = temp_dir("xcpc-app-vp-oj-plugin");
        xcpc_storage::init_workspace(&ws_dir).unwrap();

        let srk_file = data_dir.join("vp-test.srk.json");
        std::fs::write(&srk_file, SAMPLE_SRK_JSON).unwrap();

        // Create a mock oj_source plugin returning submissions for alice & bob.
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        std::fs::write(
            oj_plugin_src.join("manifest.toml"),
            r#"
id = "mock-oj"
name = "Mock OJ"
version = "1.0.0"
entry = "index.js"
capabilities = ["oj_source"]
"#,
        )
        .unwrap();
        std::fs::write(
            oj_plugin_src.join("index.js"),
            format!(
                r#"
function syncSummary(ctx) {{
  return {{ handle: ctx.handle, solved_count: 1, solved_problem_keys: [] }};
}}
function syncSubmissions(ctx, cursor) {{
  if (ctx.handle === "alice") {{
    return {{
      submissions: [
        {{
          submission_id: "sub-alice-old",
          handle: "alice",
          contest_id: "1999",
          problem_index: "A",
          problem_key: "1999A",
          problem_title: "Old",
          verdict: "AC",
          submitted_at: {old_ts}
        }},
        {{
          submission_id: "sub-alice-other",
          handle: "alice",
          contest_id: "9999",
          problem_index: "A",
          problem_key: "9999A",
          problem_title: "Other Contest",
          verdict: "AC",
          submitted_at: {sub1_ts}
        }},
        {{
          submission_id: "sub-alice-1",
          handle: "alice",
          contest_id: "1999",
          problem_index: "A",
          problem_key: "1999A",
          problem_title: "Prob A",
          verdict: "AC",
          submitted_at: {sub1_ts}
        }}
      ]
    }};
  }}
  return {{
    submissions: [
      {{
        submission_id: "sub-bob-1",
        handle: "bob",
        contest_id: "1999",
        problem_index: "B",
        problem_key: "1999B",
        problem_title: "Prob B",
        verdict: "WA",
        submitted_at: {sub2_ts}
      }}
    ]
  }};
}}
module.exports = {{ syncSummary, syncSubmissions }};
"#,
                old_ts = now - 3600,
                sub1_ts = now + 900,
                sub2_ts = now + 1500,
            ),
        )
        .unwrap();

        let ctrl = AppController::new(Some(data_dir.display().to_string()));
        assert!(
            ctrl.state
                .install_plugin_from_path(&oj_plugin_src, false)
                .ok
        );

        let imp = ctrl.info_import_local_board(srk_file.to_str().unwrap().to_owned());
        assert!(imp.ok, "{:?}", imp.error);
        let contest_id = serde_json::from_str::<Value>(imp.report_json.as_deref().unwrap())
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();

        // 1. Start VP with 2 team members bound to mock-oj.
        let start_res = ctrl.info_start_vp(
            serde_json::json!({
                "contest_id": contest_id,
                "team_name": "DreamTeam",
                "apply_freeze": true,
                "rule_set": "icpc",
                "oj_bindings": [
                    { "platform": "mock-oj", "handle": "alice", "external_contest_id": "1999" },
                    { "platform": "mock-oj", "handle": "bob", "external_contest_id": "1999" }
                ]
            })
            .to_string(),
        );
        assert!(start_res.ok, "{:?}", start_res.error);
        let session_id = serde_json::from_str::<Value>(start_res.report_json.as_deref().unwrap())
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();

        // 2. Manual run add (by label), update, delete, elapsed & settings update.
        let add_run = ctrl.info_add_vp_run(
            session_id.clone(),
            serde_json::json!({
                "problem_label": "C",
                "timestamp_seconds": 600,
                "status": "WA"
            })
            .to_string(),
        );
        assert!(add_run.ok, "{:?}", add_run.error);
        let run_id = serde_json::from_str::<Value>(add_run.report_json.as_deref().unwrap())
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();

        let upd_run = ctrl.info_update_vp_run(
            run_id.clone(),
            serde_json::json!({ "status": "TLE", "timestamp_seconds": 720 }).to_string(),
        );
        assert!(upd_run.ok, "{:?}", upd_run.error);
        assert!(ctrl.info_delete_vp_run(session_id.clone(), run_id).ok);

        assert!(ctrl.info_update_vp_elapsed(session_id.clone(), 2400).ok);
        let upd_set = ctrl.info_update_vp_settings(
            session_id.clone(),
            serde_json::json!({ "rule_set": "ccpc2026" }).to_string(),
        );
        assert!(upd_set.ok, "{:?}", upd_set.error);

        // 3. OJ auto-sync merges 2 runs (alice A AC + bob B WA) and deduplicates on re-sync.
        let oj_sync1 = ctrl.state.info_sync_vp_oj_with_host(
            &session_id,
            Arc::new(MockHttpClient::new(|_| {
                Err(xcpc_plugin::PluginError::InvalidArgument(
                    "no network".to_owned(),
                ))
            })),
            Arc::new(MemoryCredentialStore::default()),
        );
        assert!(oj_sync1.ok, "{:?}", oj_sync1.error);
        let r1: Value = serde_json::from_str(oj_sync1.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(r1["fetched"], 2);
        assert_eq!(r1["inserted"], 2);
        assert_eq!(r1["skipped"], 0);

        let oj_sync2 = ctrl.state.info_sync_vp_oj_with_host(
            &session_id,
            Arc::new(MockHttpClient::new(|_| {
                Err(xcpc_plugin::PluginError::InvalidArgument(
                    "no network".to_owned(),
                ))
            })),
            Arc::new(MemoryCredentialStore::default()),
        );
        assert!(oj_sync2.ok, "{:?}", oj_sync2.error);
        let r2: Value = serde_json::from_str(oj_sync2.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(r2["fetched"], 2);
        assert_eq!(r2["inserted"], 0);
        assert_eq!(r2["skipped"], 2);

        // 4. Live VP standings & finish & notes.
        let vp_st = ctrl.info_compute_vp_standings(session_id.clone(), None, None, None);
        assert!(vp_st.ok, "{:?}", vp_st.error);
        let vp_st_val: Value = serde_json::from_str(vp_st.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(vp_st_val["virtual_row"]["team_name"], "DreamTeam");
        assert_eq!(vp_st_val["virtual_row"]["solved"], 1);

        let fin = ctrl.info_finish_vp(session_id.clone(), None);
        assert!(fin.ok, "{:?}", fin.error);
        let fin_val: Value = serde_json::from_str(fin.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(fin_val["session"]["solved_count"], 1);
        assert!(fin_val["session"]["ended_at"].is_i64());
        assert!(
            !fin_val["upsolve_recommendations"]
                .as_array()
                .unwrap()
                .is_empty()
        );

        let notes =
            ctrl.info_update_vp_notes(session_id.clone(), "Need to upsolve B & C".to_owned());
        assert!(notes.ok, "{:?}", notes.error);

        // 5. Training log sync guards: no_workspace, then read_only, then writable.
        let no_ws = ctrl.info_sync_vp_to_training(session_id.clone());
        assert!(!no_ws.ok);
        assert_eq!(no_ws.code.as_deref(), Some("no_workspace"));

        let ro_ws = xcpc_storage::Workspace::open(&ws_dir, true).unwrap();
        ctrl.switch(ro_ws);
        let ro_res = ctrl.info_sync_vp_to_training(session_id.clone());
        assert!(!ro_res.ok);
        assert_eq!(ro_res.code.as_deref(), Some("read_only"));

        let rw_ws = xcpc_storage::Workspace::open(&ws_dir, false).unwrap();
        ctrl.switch(rw_ws);
        let rw_res = ctrl.info_sync_vp_to_training(session_id.clone());
        assert!(rw_res.ok, "{:?}", rw_res.error);
        let sync_rep: Value = serde_json::from_str(rw_res.report_json.as_deref().unwrap()).unwrap();
        assert_eq!(sync_rep["ac_count"], 1);
        assert_eq!(sync_rep["attempted_count"], 1);
        assert_eq!(sync_rep["todo_count"], 1);
        assert_eq!(sync_rep["entries_appended"], 3);

        // Verify training/logs.jsonl actually has 3 valid entries.
        let check_ws = xcpc_storage::Workspace::open(&ws_dir, true).unwrap();
        let logs = check_ws.read_training_logs().unwrap();
        assert_eq!(logs.len(), 3);
        assert_eq!(logs[0].status, xcpc_domain::TrainingLogStatus::Ac);
        assert_eq!(logs[1].status, xcpc_domain::TrainingLogStatus::Attempted);
        assert_eq!(logs[2].status, xcpc_domain::TrainingLogStatus::Todo);

        // Verify synced_workspace persisted and survives clear_board_cache.
        assert!(ctrl.info_clear_board_cache().ok);
        let got_sess = ctrl.info_get_vp_session(session_id.clone());
        assert!(got_sess.ok);
        let sess_val: Value =
            serde_json::from_str(got_sess.report_json.as_deref().unwrap()).unwrap();
        assert!(sess_val["synced_workspace"].is_string());
        assert_eq!(sess_val["notes_md"], "Need to upsolve B & C");

        // Delete VP session.
        assert!(ctrl.info_delete_vp_session(session_id).ok);
        let list_after: Vec<Value> = serde_json::from_str(
            ctrl.info_list_vp_sessions(None, None)
                .report_json
                .as_deref()
                .unwrap(),
        )
        .unwrap();
        assert!(list_after.is_empty());

        let _ = std::fs::remove_dir_all(&data_dir);
        let _ = std::fs::remove_dir_all(&ws_dir);
        let _ = std::fs::remove_dir_all(&oj_plugin_src);
    }
}
