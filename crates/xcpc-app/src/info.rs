//! Phase 9A desktop/application bridge for the Info Hub (`<dataDir>/info.db`).
//!
//! Aggregates native RSS/Atom/JSON/OPML/Nav sources, Tier-2 declarative feed descriptors,
//! and Tier-3 `info_source` plugins (`[[nav_packs]]`, `[[declarative_feeds]]`,
//! `[[info_feeds]]`, `nav_dynamic = true`) behind serde-serializable facade methods on [`State`].

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::str::FromStr;
use std::sync::Arc;

use serde::Serialize;
use serde_json::{Value, json};
use xcpc_info::{
    ContentFormat, CustomNavInput, CustomNavPatch, DB_FILENAME, DEFAULT_TTL_SECONDS,
    DeclarativeExtractSpec, DeclarativeFeedSpec, DeclarativeMode, FeedItemInput, FeedQuery,
    InfoError, InfoService, InfoSource, LocalizedText as InfoLocalizedText, MAX_SYNC_CONCURRENCY,
    NavCategoryInput, NavColumnLabels as InfoNavColumnLabels, NavEntryInput, NavLayout,
    NavPayloadInput, NavQuery, SourceKind, SyncResult, SyncStatus, parse_declarative_descriptor,
};
use xcpc_plugin::{
    CredentialStore, DeclarativeFeedMode as PluginDeclarativeMode, HttpClient,
    InfoFeedFetchContext, InfoFeedItemInput, InfoNavFetchResult, InstalledPlugin,
    NavColumnLabels as PluginNavColumnLabels, NavPackDocument, PluginCapability, PluginManager,
    SystemKeyringStore, UreqHttpClient, load_info_pack_from_dir,
};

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
}

/// Syncs one or all info sources (native `feed_url` / `nav_url`, Tier-2 `declarative_feed`,
/// and Tier-3 `plugin_feed` / `plugin_nav`) with bounded concurrency (`MAX_SYNC_CONCURRENCY = 4`).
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

    let mut to_fetch: Vec<(InfoSource, String, String, bool)> = Vec::new();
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
        let is_feed = src.kind == SourceKind::PluginFeed;
        to_fetch.push((src, pid, local_id, is_feed));
    }

    // 3. Execute dynamic QuickJS plugin fetches in bounded batches of MAX_SYNC_CONCURRENCY (4).
    for chunk in to_fetch.chunks(MAX_SYNC_CONCURRENCY) {
        let outcomes: Vec<(&InfoSource, DynamicPluginFetchOutcome)> = std::thread::scope(|s| {
            let handles: Vec<_> = chunk
                .iter()
                .map(|(src, pid, local_id, is_feed)| {
                    let http = Arc::clone(&http_client);
                    let creds = Arc::clone(&credentials);
                    let pid = pid.clone();
                    let local_id = local_id.clone();
                    let since = src.last_synced_at;
                    let is_feed = *is_feed;
                    s.spawn(move || {
                        let outcome = if is_feed {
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
                                Err(err) => DynamicPluginFetchOutcome::Feed(Err(err.to_string())),
                            }
                        } else {
                            match pm.fetch_info_nav_with_host(&pid, http, creds) {
                                Ok(res) => {
                                    DynamicPluginFetchOutcome::Nav(Ok(dynamic_nav_to_payload(&res)))
                                }
                                Err(err) => DynamicPluginFetchOutcome::Nav(Err(err.to_string())),
                            }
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

    let outcome = if source.kind == SourceKind::PluginFeed {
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
    } else {
        match pm.fetch_info_nav_with_host(pid, http_client, credentials) {
            Ok(res) => DynamicPluginFetchOutcome::Nav(Ok(dynamic_nav_to_payload(&res))),
            Err(err) => DynamicPluginFetchOutcome::Nav(Err(err.to_string())),
        }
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
        DynamicPluginFetchOutcome::Feed(Err(msg)) | DynamicPluginFetchOutcome::Nav(Err(msg)) => {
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
}
