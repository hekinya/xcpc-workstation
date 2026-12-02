use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::encoding::decode_bytes;
use crate::error::{InfoError, Result};
use crate::model::{
    LocalizedText, MAX_NAV_COPY_VALUE_CHARS, MAX_NAV_DETAIL_CHARS, NavCategoryInput,
    NavColumnLabels, NavEntryInput, NavLayout, NavPayloadInput,
};
use crate::security::{MAX_NAV_BYTES, check_payload_size, validate_external_url};

pub const MAX_NAV_CATEGORIES: usize = 64;
pub const MAX_NAV_ENTRIES: usize = 1000;

/// Raw TOML/JSON navigation manifest schema (§5.1 B + structured directory extension).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NavManifest {
    pub schema_version: u32,
    pub name: LocalizedText,
    #[serde(default)]
    pub categories: Vec<NavManifestCategory>,
    #[serde(default)]
    pub entries: Vec<NavManifestEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NavManifestCategory {
    pub id: String,
    pub name: LocalizedText,
    #[serde(default)]
    pub order: i64,
    #[serde(default)]
    pub layout: NavLayout,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub column_labels: Option<NavColumnLabels>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NavManifestEntry {
    pub id: String,
    pub category: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default)]
    pub description: LocalizedText,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_value: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_label: Option<LocalizedText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<LocalizedText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<LocalizedText>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<LocalizedText>,
    /// Optional icon: a path relative to the manifest (local manifests and plugin packs) or an
    /// `https://` image URL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// Validated navigation manifest with structured warnings for skipped invalid URLs.
#[derive(Debug, Clone)]
pub struct ParsedNavManifest {
    pub name: LocalizedText,
    pub payload: NavPayloadInput,
    pub warnings: Vec<String>,
}

/// Parse and validate a TOML or JSON navigation manifest according to §5.1 B guardrails:
/// - `<= 2 MiB`
/// - `schema_version == 1`
/// - `<= 64` categories, `<= 1000` entries
/// - Duplicate category/entry `id` rejected
/// - Every entry must provide at least one non-empty `url` or `copy_value`
/// - When `url` is present, only `http://`/`https://` allowed (invalid URLs skipped with warning)
/// - `copy_value` <= 256 chars, `detail` <= 4096 chars.
pub fn parse_nav_manifest(bytes: &[u8], hint_ext: Option<&str>) -> Result<ParsedNavManifest> {
    check_payload_size(bytes.len(), MAX_NAV_BYTES)?;

    let text = decode_bytes(bytes, None);
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err(InfoError::Parse("empty navigation manifest".to_string()));
    }

    let is_json = hint_ext
        .map(|ext| ext.eq_ignore_ascii_case("json"))
        .unwrap_or(false)
        || trimmed.starts_with('{');

    let raw: NavManifest = if is_json {
        serde_json::from_str(trimmed)?
    } else {
        toml::from_str(trimmed)?
    };

    validate_nav_manifest(raw)
}

pub fn validate_nav_manifest(raw: NavManifest) -> Result<ParsedNavManifest> {
    if raw.schema_version != 1 {
        return Err(InfoError::Validation(format!(
            "unsupported navigation manifest schema_version: {} (expected 1)",
            raw.schema_version
        )));
    }
    if raw.categories.len() > MAX_NAV_CATEGORIES {
        return Err(InfoError::Validation(format!(
            "navigation manifest has {} categories (max {MAX_NAV_CATEGORIES})",
            raw.categories.len()
        )));
    }
    if raw.entries.len() > MAX_NAV_ENTRIES {
        return Err(InfoError::Validation(format!(
            "navigation manifest has {} entries (max {MAX_NAV_ENTRIES})",
            raw.entries.len()
        )));
    }

    let mut seen_cats: HashSet<String> = HashSet::new();
    let mut categories = Vec::with_capacity(raw.categories.len());
    let mut cat_orders: HashMap<String, i64> = HashMap::new();

    for cat in raw.categories {
        let id = cat.id.trim().to_string();
        if id.is_empty() {
            return Err(InfoError::Validation(
                "navigation category id must not be empty".to_string(),
            ));
        }
        if !seen_cats.insert(id.clone()) {
            return Err(InfoError::Validation(format!(
                "duplicate navigation category id: '{id}'"
            )));
        }
        let column_labels = cat.column_labels.filter(|cl| !cl.is_empty());
        cat_orders.insert(id.clone(), cat.order);
        categories.push(NavCategoryInput {
            id,
            name: cat.name,
            order: cat.order,
            layout: cat.layout,
            column_labels,
        });
    }

    let mut seen_entries: HashSet<String> = HashSet::new();
    let mut entries = Vec::with_capacity(raw.entries.len());
    let mut warnings = Vec::new();

    for (idx, entry) in raw.entries.into_iter().enumerate() {
        let id = entry.id.trim().to_string();
        if id.is_empty() {
            return Err(InfoError::Validation(format!(
                "navigation entry #{idx} has empty id"
            )));
        }
        if !seen_entries.insert(id.clone()) {
            return Err(InfoError::Validation(format!(
                "duplicate navigation entry id: '{id}'"
            )));
        }

        let copy_value = entry
            .copy_value
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        if let Some(ref cv) = copy_value
            && cv.chars().count() > MAX_NAV_COPY_VALUE_CHARS
        {
            return Err(InfoError::Validation(format!(
                "nav entry '{id}' copy_value exceeds {MAX_NAV_COPY_VALUE_CHARS} chars"
            )));
        }

        let detail = entry.detail.filter(|d| !d.is_empty());
        if let Some(ref d) = detail
            && d.max_char_len() > MAX_NAV_DETAIL_CHARS
        {
            return Err(InfoError::Validation(format!(
                "nav entry '{id}' detail exceeds {MAX_NAV_DETAIL_CHARS} chars"
            )));
        }

        let raw_url = entry
            .url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let valid_url = match raw_url {
            Some(u) => match validate_external_url(u) {
                Ok(parsed) => Some(parsed.to_string()),
                Err(err) => {
                    warnings.push(format!(
                        "nav entry '{id}' skipped due to invalid URL '{u}': {err}"
                    ));
                    continue;
                }
            },
            None => None,
        };

        if valid_url.is_none() && copy_value.is_none() {
            return Err(InfoError::Validation(format!(
                "nav entry '{id}' must specify at least one of 'url' or 'copy_value'"
            )));
        }

        let category = entry.category.trim().to_string();
        if category.is_empty() {
            warnings.push(format!("nav entry '{id}' skipped: empty category"));
            continue;
        }
        let title = entry.title.trim().to_string();
        if title.is_empty() {
            warnings.push(format!("nav entry '{id}' skipped: empty title"));
            continue;
        }

        let cat_base_order = cat_orders.get(&category).copied().unwrap_or(0);
        entries.push(NavEntryInput {
            id,
            category,
            title,
            url: valid_url,
            description: entry.description,
            tags: entry
                .tags
                .into_iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect(),
            sort_order: Some(cat_base_order * 1000 + idx as i64),
            copy_value,
            copy_label: entry.copy_label.filter(|v| !v.is_empty()),
            meta: entry.meta.filter(|v| !v.is_empty()),
            note: entry.note.filter(|v| !v.is_empty()),
            detail,
            icon: entry
                .icon
                .map(|i| i.trim().to_string())
                .filter(|i| !i.is_empty()),
        });
    }

    Ok(ParsedNavManifest {
        name: raw.name,
        payload: NavPayloadInput {
            categories,
            entries,
        },
        warnings,
    })
}
