//! Core engine for XCPC Workstation Info Hub (`<dataDir>/info.db`).
//!
//! Provides:
//! - SQLite + FTS5 persistence with versioned migrations (`db`)
//! - Tier-1 RSS 2.0 / Atom 1.0 / JSON Feed 1.1 parsers (`feed`), OPML 2.0 (`opml`),
//!   and TOML/JSON navigation manifests (`nav`)
//! - Tier-2 non-Turing-complete declarative HTML/JSON feed extraction (`declarative`)
//! - HTML/Markdown/Text sanitization to safe Markdown with zero remote image fetches (`sanitize`)
//! - HTTPS-only conditional HTTP fetching with hop-by-hop redirect validation (`fetch`, `security`)
//! - High-level `InfoService` facade for `xcpc-app`, `xcpc-mcp`, and CLI (`service`)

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
    MAX_DECLARATIVE_DESCRIPTOR_BYTES, MAX_DECLARATIVE_RESPONSE_BYTES, MAX_FEED_BYTES,
    MAX_NAV_BYTES, MAX_OPML_BYTES, MAX_REDIRECT_HOPS, compute_stable_item_key,
    normalize_url_for_dedup, resolve_and_validate_external_url, validate_external_url,
    validate_source_url,
};
pub use service::{InfoService, MAX_SYNC_CONCURRENCY};

#[cfg(test)]
mod tests;
