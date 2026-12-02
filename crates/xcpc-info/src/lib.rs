//! Core engine for XCPC Workstation Info Hub (`<dataDir>/info.db`).
//!
//! Provides:
//! - SQLite + FTS5 persistence with versioned migrations (`db`)
//! - Tier-1 RSS 2.0 / Atom 1.0 / JSON Feed 1.1 parsers (`feed`), OPML 2.0 (`opml`),
//!   and TOML/JSON navigation manifests (`nav`)
//! - Tier-2 non-Turing-complete declarative HTML/JSON feed extraction (`declarative`)
//! - HTML/Markdown/Text sanitization to safe Markdown with zero remote image fetches (`sanitize`)
//! - HTTPS-only conditional HTTP fetching with hop-by-hop redirect validation (`fetch`, `security`)
//! - Unified Board & VP models (`board_model`), RankLand / XCPCIO / CLICS protocol parsers
//!   (`board_parsers`), millisecond in-memory standings engine (`board_engine`), and gzip
//!   compressed board cache (`board_cache`)
//! - High-level `InfoService` facade for `xcpc-app`, `xcpc-mcp`, and CLI (`service`)

pub mod board_cache;
pub mod board_engine;
pub mod board_model;
pub mod board_parsers;
pub mod date;
pub mod db;
pub mod declarative;
pub mod encoding;
pub mod error;
pub mod favicon;
pub mod feed;
pub mod fetch;
pub mod model;
pub mod nav;
pub mod opml;
pub mod sanitize;
pub mod security;
pub mod service;

pub use board_cache::{BOARD_CACHE_DIRNAME, BoardCache};
pub use board_engine::{StandingsOptions, VIRTUAL_TEAM_ID, compute_standings, team_timeline};
pub use board_model::{
    BoardContestData, BoardContestMeta, BoardContestQuery, BoardContestSummary, BoardMedal,
    BoardMedalConfig, BoardMedalLine, BoardMedalLines, BoardProblemCell, BoardProblemCellStatus,
    BoardProblemStat, BoardRow, BoardRuleSet, BoardRun, BoardRunStatus, BoardStandings, BoardTeam,
    DEFAULT_BOARD_DURATION_SECONDS, DEFAULT_BOARD_FROZEN_SECONDS, DEFAULT_BOARD_PENALTY_MINUTES,
    MAX_VP_OJ_BINDINGS, TeamTimelineEntry, UpsolveRecommendation, VirtualMedalDelta,
    VpFinishSummary, VpOjBinding, VpRun, VpRunInput, VpSession, default_problem_label,
};
pub use board_parsers::{
    fetch_clics_contest_remote, fetch_xcpcio_contest_remote, import_local_board_from_path,
    normalize_epoch_seconds, normalize_run_timestamp_seconds, parse_clics_contest_json,
    parse_clics_contests_list, parse_clics_event_feed, parse_srk_bytes, parse_xcpcio_contest,
    parse_xcpcio_contest_list,
};
pub use db::{DB_FILENAME, InfoDb, SCHEMA_VERSION};
pub use declarative::{
    DeclarativeExtractSpec, DeclarativeFeedSpec, DeclarativeMode, MAX_DECLARATIVE_ITEMS,
    extract_declarative_items, parse_declarative_descriptor, validate_declarative_spec,
};
pub use error::{InfoError, Result};
pub use favicon::{FaviconStore, IconData, IconRequest, load_bundled_icon, normalize_icon};
pub use feed::{ParsedFeed, parse_feed};
pub use fetch::{FetchOptions, FetchOutcome, Fetcher, HttpFetcher};
pub use model::{
    ContentFormat, CustomNavEntry, CustomNavInput, CustomNavPatch, DEFAULT_RETENTION_LIMIT,
    DEFAULT_TTL_SECONDS, FeedItemInput, FeedQuery, InfoItem, InfoItemSummary, InfoSource,
    LocalizedText, MAX_NAV_COPY_VALUE_CHARS, MAX_NAV_DETAIL_CHARS, NavCategoryGroup,
    NavCategoryInput, NavColumnLabels, NavEntry, NavEntryInput, NavLayout, NavListResult,
    NavPayloadInput, NavQuery, OpmlImportReport, SourceFilter, SourceKind, SyncResult, SyncStatus,
};
pub use nav::{
    MAX_NAV_CATEGORIES, MAX_NAV_ENTRIES, NavManifest, NavManifestCategory, NavManifestEntry,
    ParsedNavManifest, parse_nav_manifest, validate_nav_manifest,
};
pub use opml::{OpmlOutline, ParsedOpml, export_opml, parse_opml};
pub use sanitize::{SUMMARY_MAX_CHARS, build_summary, html_to_markdown, sanitize_content};
pub use security::{
    MAX_BOARD_BYTES, MAX_BOARD_ZIP_ENTRIES, MAX_BOARD_ZIP_UNCOMPRESSED_BYTES,
    MAX_DECLARATIVE_DESCRIPTOR_BYTES, MAX_DECLARATIVE_RESPONSE_BYTES, MAX_FEED_BYTES,
    MAX_NAV_BYTES, MAX_OPML_BYTES, MAX_REDIRECT_HOPS, compute_stable_item_key,
    normalize_url_for_dedup, resolve_and_validate_external_url, validate_external_url,
    validate_source_url,
};
pub use service::{InfoService, LOCAL_BOARD_SOURCE_ID, MAX_SYNC_CONCURRENCY};

#[cfg(test)]
mod board_tests;
#[cfg(test)]
mod tests;
