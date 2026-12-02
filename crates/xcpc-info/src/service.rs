use std::path::Path;
use std::sync::Arc;

use url::Url;

use crate::date::now_unix_secs;
use crate::db::InfoDb;
use crate::declarative::{
    DeclarativeFeedSpec, extract_declarative_items, validate_declarative_spec,
};
use crate::error::{InfoError, Result};
use crate::feed::parse_feed;
use crate::fetch::{FetchOptions, FetchOutcome, Fetcher, HttpFetcher};
use crate::model::{
    CustomNavEntry, CustomNavInput, CustomNavPatch, DEFAULT_RETENTION_LIMIT, DEFAULT_TTL_SECONDS,
    FeedItemInput, FeedQuery, InfoItem, InfoItemSummary, InfoSource, LocalizedText, NavListResult,
    NavPayloadInput, NavQuery, OpmlImportReport, SourceFilter, SourceKind, SyncResult, SyncStatus,
};
use crate::nav::parse_nav_manifest;
use crate::opml::{export_opml, parse_opml};
use crate::security::{
    MAX_DECLARATIVE_RESPONSE_BYTES, MAX_FEED_BYTES, MAX_NAV_BYTES, native_source_id,
    plugin_source_id, sha256_hex, validate_source_url,
};

/// Default concurrency cap for silent/manual multi-source network refreshes (§4.3).
pub const MAX_SYNC_CONCURRENCY: usize = 4;

/// High-level facade for `xcpc-app`, `xcpc-mcp`, and CLI consumers.
pub struct InfoService {
    db: InfoDb,
    fetcher: Arc<dyn Fetcher>,
    retention_limit: usize,
}

impl InfoService {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let db = InfoDb::open(path)?;
        Ok(Self {
            db,
            fetcher: Arc::new(HttpFetcher::new()),
            retention_limit: DEFAULT_RETENTION_LIMIT,
        })
    }

    pub fn open_in_memory() -> Result<Self> {
        let db = InfoDb::open_in_memory()?;
        Ok(Self {
            db,
            fetcher: Arc::new(HttpFetcher::new()),
            retention_limit: DEFAULT_RETENTION_LIMIT,
        })
    }

    pub fn with_fetcher(db: InfoDb, fetcher: Arc<dyn Fetcher>) -> Self {
        Self {
            db,
            fetcher,
            retention_limit: DEFAULT_RETENTION_LIMIT,
        }
    }

    pub fn with_retention_limit(mut self, limit: usize) -> Self {
        self.retention_limit = limit.max(1);
        self
    }

    pub fn db(&self) -> &InfoDb {
        &self.db
    }

    pub fn db_mut(&mut self) -> &mut InfoDb {
        &mut self.db
    }

    // -----------------------------------------------------------------------
    // Source CRUD
    // -----------------------------------------------------------------------

    pub fn add_feed_source(
        &self,
        url: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
    ) -> Result<InfoSource> {
        let parsed = validate_source_url(url)?;
        let normalized_url = parsed.to_string();
        let id = native_source_id("feed", &normalized_url);
        let display_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| default_source_name(&normalized_url));

        let source = InfoSource {
            id,
            kind: SourceKind::FeedUrl,
            name: LocalizedText::Plain(display_name),
            url: Some(normalized_url),
            plugin_id: None,
            enabled: true,
            ttl_seconds: ttl_seconds.unwrap_or(DEFAULT_TTL_SECONDS).max(60),
            etag: None,
            last_modified: None,
            body_hash: None,
            last_synced_at: None,
            last_error: None,
            consecutive_failures: 0,
            next_retry_at: None,
            config_json: None,
            filter: SourceFilter::default(),
            created_at: now_unix_secs(),
        };
        self.db.upsert_source(&source)?;
        Ok(self.db.get_source(&source.id)?.unwrap_or(source))
    }

    /// Add a remote HTTPS or local file navigation manifest source.
    pub fn add_nav_source(
        &self,
        url_or_path: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
    ) -> Result<InfoSource> {
        let trimmed = url_or_path.trim();
        if trimmed.is_empty() {
            return Err(InfoError::InvalidUrl(
                "nav source URL or path must not be empty".to_string(),
            ));
        }

        let stored_loc = if is_http_like(trimmed) {
            validate_source_url(trimmed)?.to_string()
        } else {
            trimmed.to_string()
        };
        let default_name = default_source_name(&stored_loc);

        let id = native_source_id("nav", &stored_loc);
        let display_name = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or(default_name);

        let source = InfoSource {
            id,
            kind: SourceKind::NavUrl,
            name: LocalizedText::Plain(display_name),
            url: Some(stored_loc),
            plugin_id: None,
            enabled: true,
            ttl_seconds: ttl_seconds.unwrap_or(DEFAULT_TTL_SECONDS).max(60),
            etag: None,
            last_modified: None,
            body_hash: None,
            last_synced_at: None,
            last_error: None,
            consecutive_failures: 0,
            next_retry_at: None,
            config_json: None,
            filter: SourceFilter::default(),
            created_at: now_unix_secs(),
        };
        self.db.upsert_source(&source)?;
        Ok(self.db.get_source(&source.id)?.unwrap_or(source))
    }

    /// Add or update a Tier-2 declarative feed source (native or plugin-declared).
    pub fn add_declarative_feed(
        &self,
        spec: &DeclarativeFeedSpec,
        plugin_id: Option<&str>,
    ) -> Result<InfoSource> {
        validate_declarative_spec(spec)?;
        let id = match plugin_id {
            Some(pid) => plugin_source_id(pid, &spec.id),
            None => native_source_id("decl", &format!("{}:{}", spec.id, spec.url)),
        };
        let config_json = serde_json::to_string(spec)?;
        let source = InfoSource {
            id,
            kind: SourceKind::DeclarativeFeed,
            name: spec.name.clone(),
            url: Some(spec.url.clone()),
            plugin_id: plugin_id.map(ToOwned::to_owned),
            enabled: true,
            ttl_seconds: spec.ttl_seconds.max(60),
            etag: None,
            last_modified: None,
            body_hash: None,
            last_synced_at: None,
            last_error: None,
            consecutive_failures: 0,
            next_retry_at: None,
            config_json: Some(config_json),
            filter: SourceFilter::default(),
            created_at: now_unix_secs(),
        };
        self.db.upsert_source(&source)?;
        Ok(self.db.get_source(&source.id)?.unwrap_or(source))
    }

    /// Register or update a Tier-3 plugin feed/nav source.
    pub fn upsert_plugin_source(
        &self,
        plugin_id: &str,
        source_id: &str,
        kind: SourceKind,
        name: impl Into<LocalizedText>,
        ttl_seconds: Option<i64>,
        enabled: bool,
    ) -> Result<InfoSource> {
        self.upsert_plugin_source_with_filter(
            plugin_id,
            source_id,
            kind,
            name,
            ttl_seconds,
            enabled,
            SourceFilter::default(),
        )
    }

    /// Register or update a Tier-3 plugin feed/nav source with an optional initial filter
    /// applied only on first insertion (existing user-configured filters are preserved on update).
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_plugin_source_with_filter(
        &self,
        plugin_id: &str,
        source_id: &str,
        kind: SourceKind,
        name: impl Into<LocalizedText>,
        ttl_seconds: Option<i64>,
        enabled: bool,
        initial_filter: SourceFilter,
    ) -> Result<InfoSource> {
        let name = match name.into() {
            LocalizedText::Plain(p) => LocalizedText::Plain(p.trim().to_string()),
            other => other,
        };
        if !kind.is_plugin() {
            return Err(InfoError::InvalidSource(format!(
                "expected plugin_feed or plugin_nav, got {kind}"
            )));
        }
        let id = plugin_source_id(plugin_id, source_id);
        let source = InfoSource {
            id,
            kind,
            name,
            url: None,
            plugin_id: Some(plugin_id.to_string()),
            enabled,
            ttl_seconds: ttl_seconds.unwrap_or(DEFAULT_TTL_SECONDS).max(60),
            etag: None,
            last_modified: None,
            body_hash: None,
            last_synced_at: None,
            last_error: None,
            consecutive_failures: 0,
            next_retry_at: None,
            config_json: None,
            filter: initial_filter.normalized(),
            created_at: now_unix_secs(),
        };
        self.db.upsert_source(&source)?;
        Ok(self.db.get_source(&source.id)?.unwrap_or(source))
    }

    pub fn set_source_filter(&self, id: &str, filter: &SourceFilter) -> Result<InfoSource> {
        self.db.set_source_filter(id, filter)
    }

    pub fn list_sources(
        &self,
        kind: Option<SourceKind>,
        enabled_only: bool,
    ) -> Result<Vec<InfoSource>> {
        self.db.list_sources(kind, enabled_only)
    }

    pub fn get_source(&self, id: &str) -> Result<Option<InfoSource>> {
        self.db.get_source(id)
    }

    pub fn update_source(
        &self,
        id: &str,
        name: Option<&str>,
        ttl_seconds: Option<i64>,
        enabled: Option<bool>,
    ) -> Result<InfoSource> {
        self.db.update_source(id, name, ttl_seconds, enabled)
    }

    pub fn set_source_enabled(&self, id: &str, enabled: bool) -> Result<InfoSource> {
        self.db.update_source(id, None, None, Some(enabled))
    }

    pub fn remove_source(&self, id: &str) -> Result<bool> {
        self.db.remove_source(id)
    }

    // -----------------------------------------------------------------------
    // Sync (Single + Bounded-Concurrency Batch)
    // -----------------------------------------------------------------------

    /// Check whether a source is due for sync at `now` (respecting TTL cooldown and backoff).
    pub fn should_sync_source(source: &InfoSource, now: i64, force: bool) -> bool {
        if !source.enabled {
            return false;
        }
        if force {
            return true;
        }
        if let Some(next_retry) = source.next_retry_at
            && now < next_retry
        {
            return false;
        }
        if let Some(last_synced) = source.last_synced_at
            && now < last_synced.saturating_add(source.ttl_seconds)
        {
            return false;
        }
        true
    }

    /// Sync a single native (`feed_url`, `nav_url`) or Tier-2 (`declarative_feed`) source.
    pub fn sync_source(&mut self, source_id: &str, force: bool) -> Result<SyncResult> {
        let source = self
            .db
            .get_source(source_id)?
            .ok_or_else(|| InfoError::NotFound(format!("source not found: {source_id}")))?;
        let now = now_unix_secs();

        if !Self::should_sync_source(&source, now, force) {
            return Ok(SyncResult {
                source_id: source.id,
                status: SyncStatus::SkippedCooldown,
                items_upserted: 0,
                items_pruned: 0,
                warnings: Vec::new(),
                error: None,
            });
        }

        let fetched = fetch_source_payload(&source, self.fetcher.as_ref());
        self.apply_fetched_source(&source, fetched, now)
    }

    /// Sync all enabled native & declarative sources with bounded concurrency (`MAX_SYNC_CONCURRENCY = 4`).
    pub fn sync_all(&mut self, force: bool) -> Result<Vec<SyncResult>> {
        let now = now_unix_secs();
        let all_sources = self.db.list_sources(None, true)?;

        let mut results = Vec::new();
        let mut to_fetch = Vec::new();

        for src in all_sources {
            if src.kind.is_plugin() {
                continue; // Tier-3 QuickJS plugins are orchestrated by xcpc-app
            }
            if !Self::should_sync_source(&src, now, force) {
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
            to_fetch.push(src);
        }

        // Fetch in chunks of MAX_SYNC_CONCURRENCY using scoped threads, then apply sequentially to SQLite.
        for chunk in to_fetch.chunks(MAX_SYNC_CONCURRENCY) {
            let fetcher = Arc::clone(&self.fetcher);
            let fetched_batch: Vec<(&InfoSource, Result<FetchedPayload>)> =
                std::thread::scope(|s| {
                    let handles: Vec<_> = chunk
                        .iter()
                        .map(|src| {
                            let f = Arc::clone(&fetcher);
                            s.spawn(move || (src, fetch_source_payload(src, f.as_ref())))
                        })
                        .collect();
                    handles
                        .into_iter()
                        .map(|h| {
                            h.join().unwrap_or_else(|_| {
                                panic!("sync worker thread panicked unexpectedly")
                            })
                        })
                        .collect()
                });

            for (src, payload) in fetched_batch {
                let res = self.apply_fetched_source(src, payload, now)?;
                results.push(res);
            }
        }

        Ok(results)
    }

    fn apply_fetched_source(
        &mut self,
        source: &InfoSource,
        fetched: Result<FetchedPayload>,
        now: i64,
    ) -> Result<SyncResult> {
        let payload = match fetched {
            Ok(p) => p,
            Err(err) => {
                let msg = err.to_string();
                self.db.record_sync_failure(&source.id, now, &msg)?;
                return Ok(SyncResult {
                    source_id: source.id.clone(),
                    status: SyncStatus::Error,
                    items_upserted: 0,
                    items_pruned: 0,
                    warnings: Vec::new(),
                    error: Some(msg),
                });
            }
        };

        match payload {
            FetchedPayload::NotModified {
                etag,
                last_modified,
            } => {
                self.db.record_sync_success(
                    &source.id,
                    now,
                    etag.as_deref(),
                    last_modified.as_deref(),
                    None,
                )?;
                Ok(SyncResult {
                    source_id: source.id.clone(),
                    status: SyncStatus::NotModified,
                    items_upserted: 0,
                    items_pruned: 0,
                    warnings: Vec::new(),
                    error: None,
                })
            }
            FetchedPayload::Body {
                body,
                body_hash,
                content_type,
                etag,
                last_modified,
                final_url,
                hint_ext,
            } => {
                // Layer 2: SHA-256 body hash skip (§4.3)
                if source.body_hash.as_deref() == Some(body_hash.as_str()) {
                    self.db.record_sync_success(
                        &source.id,
                        now,
                        etag.as_deref(),
                        last_modified.as_deref(),
                        Some(&body_hash),
                    )?;
                    return Ok(SyncResult {
                        source_id: source.id.clone(),
                        status: SyncStatus::UnchangedHash,
                        items_upserted: 0,
                        items_pruned: 0,
                        warnings: Vec::new(),
                        error: None,
                    });
                }

                // Parse/apply failures must stay scoped to this source: record them and
                // keep syncing the rest instead of aborting the whole round with `?`.
                let mut apply = || -> Result<(usize, usize, Vec<String>, Option<LocalizedText>)> {
                    match source.kind {
                    SourceKind::FeedUrl => {
                        let parsed = parse_feed(
                            &body,
                            content_type.as_deref(),
                            final_url.as_deref().or(source.url.as_deref()),
                        )?;
                        let base = parsed
                            .link
                            .as_deref()
                            .or(final_url.as_deref())
                            .or(source.url.as_deref())
                            .and_then(|u| Url::parse(u).ok());
                        let (upserted, pruned) = self.db.upsert_feed_items(
                            &source.id,
                            &parsed.items,
                            now,
                            self.retention_limit,
                            base.as_ref(),
                        )?;
                        Ok((upserted, pruned, parsed.warnings, parsed.title.map(LocalizedText::Plain)))
                    }
                    SourceKind::NavUrl => {
                        let mut parsed = parse_nav_manifest(&body, hint_ext.as_deref())?;
                        let manifest_loc = final_url.as_deref().or(source.url.as_deref());
                        for entry in &mut parsed.payload.entries {
                            entry.icon = entry
                                .icon
                                .take()
                                .and_then(|icon| resolve_manifest_icon(manifest_loc, &icon));
                        }
                        let count = self.db.replace_source_nav(&source.id, &parsed.payload)?;
                        Ok((count, 0, parsed.warnings, Some(parsed.name)))
                    }
                    SourceKind::DeclarativeFeed => {
                        let raw_cfg = source.config_json.as_deref().ok_or_else(|| {
                            InfoError::InvalidSource(format!(
                                "declarative source '{}' missing config_json",
                                source.id
                            ))
                        })?;
                        let spec: DeclarativeFeedSpec = serde_json::from_str(raw_cfg)?;
                        let (items, warnings) =
                            extract_declarative_items(&spec, &body, content_type.as_deref())?;
                        let base = Url::parse(&spec.url).ok();
                        let (upserted, pruned) = self.db.upsert_feed_items(
                            &source.id,
                            &items,
                            now,
                            self.retention_limit,
                            base.as_ref(),
                        )?;
                        Ok((upserted, pruned, warnings, None))
                    }
                    SourceKind::PluginFeed | SourceKind::PluginNav => {
                        Err(InfoError::InvalidSource(
                            "plugin sources must be ingested via ingest_plugin_feed / ingest_plugin_nav"
                                .to_string(),
                        ))
                    }
                }
                };
                let apply_result = apply();

                match apply_result {
                    Ok((items_upserted, items_pruned, warnings, title)) => {
                        // Sources added without an explicit name default to the host / file
                        // stem; replace that placeholder with the feed's or manifest's own title.
                        if let Some(title) = title.filter(|t| !t.is_empty())
                            && source.url.as_deref().is_some_and(|u| {
                                source.name == LocalizedText::Plain(default_source_name(u))
                            })
                        {
                            self.db.rename_source(&source.id, &title)?;
                        }
                        self.db.record_sync_success(
                            &source.id,
                            now,
                            etag.as_deref(),
                            last_modified.as_deref(),
                            Some(&body_hash),
                        )?;
                        Ok(SyncResult {
                            source_id: source.id.clone(),
                            status: SyncStatus::Updated,
                            items_upserted,
                            items_pruned,
                            warnings,
                            error: None,
                        })
                    }
                    Err(err) => {
                        let msg = err.to_string();
                        self.db.record_sync_failure(&source.id, now, &msg)?;
                        Ok(SyncResult {
                            source_id: source.id.clone(),
                            status: SyncStatus::Error,
                            items_upserted: 0,
                            items_pruned: 0,
                            warnings: Vec::new(),
                            error: Some(msg),
                        })
                    }
                }
            }
        }
    }

    // -----------------------------------------------------------------------
    // Plugin Ingestion & Lifecycle
    // -----------------------------------------------------------------------

    pub fn ingest_plugin_feed(
        &mut self,
        source_id: &str,
        items: &[FeedItemInput],
    ) -> Result<SyncResult> {
        let _source = self
            .db
            .get_source(source_id)?
            .ok_or_else(|| InfoError::NotFound(format!("source not found: {source_id}")))?;
        let now = now_unix_secs();
        let (upserted, pruned) =
            self.db
                .upsert_feed_items(source_id, items, now, self.retention_limit, None)?;
        self.db
            .record_sync_success(source_id, now, None, None, None)?;
        Ok(SyncResult {
            source_id: source_id.to_string(),
            status: SyncStatus::Updated,
            items_upserted: upserted,
            items_pruned: pruned,
            warnings: Vec::new(),
            error: None,
        })
    }

    pub fn ingest_plugin_nav(
        &mut self,
        source_id: &str,
        payload: &NavPayloadInput,
    ) -> Result<SyncResult> {
        let _source = self
            .db
            .get_source(source_id)?
            .ok_or_else(|| InfoError::NotFound(format!("source not found: {source_id}")))?;
        let now = now_unix_secs();
        let count = self.db.replace_source_nav(source_id, payload)?;
        self.db
            .record_sync_success(source_id, now, None, None, None)?;
        Ok(SyncResult {
            source_id: source_id.to_string(),
            status: SyncStatus::Updated,
            items_upserted: count,
            items_pruned: 0,
            warnings: Vec::new(),
            error: None,
        })
    }

    pub fn record_plugin_sync_error(&self, source_id: &str, error: &str) -> Result<()> {
        self.db
            .record_sync_failure(source_id, now_unix_secs(), error)?;
        Ok(())
    }

    pub fn set_plugin_enabled(&self, plugin_id: &str, enabled: bool) -> Result<usize> {
        self.db.set_plugin_enabled(plugin_id, enabled)
    }

    pub fn uninstall_plugin_sources(&mut self, plugin_id: &str) -> Result<usize> {
        self.db.uninstall_plugin_sources(plugin_id)
    }

    // -----------------------------------------------------------------------
    // Feed Item Queries & Actions
    // -----------------------------------------------------------------------

    pub fn list_items(&self, query: &FeedQuery) -> Result<Vec<InfoItemSummary>> {
        self.db.list_items(query)
    }

    pub fn get_item(&self, id: &str) -> Result<Option<InfoItem>> {
        self.db.get_item(id)
    }

    pub fn mark_read(&self, id: &str, is_read: bool) -> Result<bool> {
        self.db.set_item_read(id, is_read)
    }

    pub fn mark_all_read(&self, source_id: Option<&str>) -> Result<usize> {
        self.db.mark_all_read(source_id)
    }

    pub fn set_starred(&self, id: &str, is_starred: bool) -> Result<bool> {
        self.db.set_item_starred(id, is_starred)
    }

    pub fn toggle_starred(&self, id: &str) -> Result<bool> {
        self.db.toggle_item_starred(id)
    }

    // -----------------------------------------------------------------------
    // Navigation Queries & Actions
    // -----------------------------------------------------------------------

    pub fn list_nav(&self, query: &NavQuery) -> Result<NavListResult> {
        self.db.list_nav(query)
    }

    pub fn add_custom_nav(&self, input: &CustomNavInput) -> Result<CustomNavEntry> {
        self.db.add_custom_nav(input)
    }

    pub fn update_custom_nav(&self, id: &str, patch: &CustomNavPatch) -> Result<CustomNavEntry> {
        self.db.update_custom_nav(id, patch)
    }

    pub fn remove_custom_nav(&self, id: &str) -> Result<bool> {
        self.db.remove_custom_nav(id)
    }

    pub fn pin_nav(&self, entry_id: &str) -> Result<()> {
        self.db.pin_nav(entry_id)
    }

    pub fn unpin_nav(&self, entry_id: &str) -> Result<bool> {
        self.db.unpin_nav(entry_id)
    }

    // -----------------------------------------------------------------------
    // OPML Import / Export
    // -----------------------------------------------------------------------

    pub fn import_opml_bytes(&self, bytes: &[u8]) -> Result<OpmlImportReport> {
        let parsed = parse_opml(bytes)?;
        let existing_urls: std::collections::HashSet<String> = self
            .db
            .list_sources(Some(SourceKind::FeedUrl), false)?
            .into_iter()
            .filter_map(|s| s.url)
            .collect();

        let mut report = OpmlImportReport {
            added: Vec::new(),
            skipped_duplicates: parsed.skipped_duplicates,
            warnings: parsed.warnings,
        };

        for outline in parsed.outlines {
            if existing_urls.contains(&outline.xml_url) {
                report.skipped_duplicates += 1;
                continue;
            }
            let src = self.add_feed_source(&outline.xml_url, Some(&outline.title), None)?;
            report.added.push(src);
        }

        Ok(report)
    }

    pub fn export_opml_string(&self, title: Option<&str>) -> Result<String> {
        let sources = self.db.list_sources(Some(SourceKind::FeedUrl), false)?;
        Ok(export_opml(
            &sources,
            title.unwrap_or("XCPC Workstation Feeds"),
        ))
    }
}

enum FetchedPayload {
    NotModified {
        etag: Option<String>,
        last_modified: Option<String>,
    },
    Body {
        body: Vec<u8>,
        body_hash: String,
        content_type: Option<String>,
        etag: Option<String>,
        last_modified: Option<String>,
        final_url: Option<String>,
        hint_ext: Option<String>,
    },
}

fn fetch_source_payload(source: &InfoSource, fetcher: &dyn Fetcher) -> Result<FetchedPayload> {
    let loc = source.url.as_deref().ok_or_else(|| {
        InfoError::InvalidSource(format!("source '{}' has no URL/path", source.id))
    })?;

    // Local file support for nav_url (§5.1 B)
    if source.kind == SourceKind::NavUrl && !is_http_like(loc) {
        let path = Path::new(loc);
        let meta = std::fs::metadata(path)?;
        if meta.len() as usize > MAX_NAV_BYTES {
            return Err(InfoError::PayloadTooLarge {
                limit: MAX_NAV_BYTES,
                actual: meta.len() as usize,
            });
        }
        let body = std::fs::read(path)?;
        let body_hash = sha256_hex(&body);
        let hint_ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(ToOwned::to_owned);
        return Ok(FetchedPayload::Body {
            body,
            body_hash,
            content_type: None,
            etag: None,
            last_modified: None,
            final_url: None,
            hint_ext,
        });
    }

    let max_bytes = match source.kind {
        SourceKind::FeedUrl => MAX_FEED_BYTES,
        SourceKind::NavUrl => MAX_NAV_BYTES,
        SourceKind::DeclarativeFeed => MAX_DECLARATIVE_RESPONSE_BYTES,
        SourceKind::PluginFeed | SourceKind::PluginNav => {
            return Err(InfoError::InvalidSource(
                "plugin sources cannot be fetched directly by HttpFetcher".to_string(),
            ));
        }
    };

    let opts = FetchOptions {
        etag: source.etag.clone(),
        last_modified: source.last_modified.clone(),
        max_bytes,
    };

    match fetcher.fetch(loc, &opts)? {
        FetchOutcome::NotModified {
            etag,
            last_modified,
        } => Ok(FetchedPayload::NotModified {
            etag,
            last_modified,
        }),
        FetchOutcome::Ok {
            body,
            body_hash,
            content_type,
            etag,
            last_modified,
            final_url,
        } => {
            let hint_ext = Url::parse(&final_url).ok().and_then(|u| {
                u.path()
                    .rsplit('.')
                    .next()
                    .filter(|ext| ext.len() <= 8)
                    .map(ToOwned::to_owned)
            });
            Ok(FetchedPayload::Body {
                body,
                body_hash,
                content_type,
                etag,
                last_modified,
                final_url: Some(final_url),
                hint_ext,
            })
        }
    }
}

fn is_http_like(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://")
}

/// Placeholder name for a source added without an explicit name: the URL host, or the file stem
/// of a local manifest path. Replaced by the feed's / manifest's own title after the first sync.
fn default_source_name(url_or_path: &str) -> String {
    if is_http_like(url_or_path)
        && let Ok(parsed) = Url::parse(url_or_path)
        && let Some(host) = parsed.host_str()
    {
        return host.to_string();
    }
    Path::new(url_or_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(url_or_path)
        .to_string()
}

/// Resolves a manifest entry's `icon` against the manifest location: remote manifests yield an
/// absolute `https://` image URL; local manifests embed the file next to them as a `data:` URI.
fn resolve_manifest_icon(manifest_loc: Option<&str>, icon: &str) -> Option<String> {
    let icon = icon.trim();
    if icon.is_empty() {
        return None;
    }
    if icon.starts_with("https://") {
        return Some(icon.to_owned());
    }
    let loc = manifest_loc?;
    if is_http_like(loc) {
        let joined = Url::parse(loc).ok()?.join(icon).ok()?;
        return (joined.scheme() == "https"
            || crate::security::validate_source_url(joined.as_str()).is_ok())
        .then(|| joined.to_string());
    }
    let dir = Path::new(loc).parent()?;
    crate::favicon::load_bundled_icon(dir, icon)
        .ok()
        .map(|d| d.to_data_uri())
}
