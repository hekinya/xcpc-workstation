use sha2::{Digest, Sha256};
use url::{Host, Url};

use crate::error::{InfoError, Result};

/// Maximum response body size for standard feeds (4 MiB).
pub const MAX_FEED_BYTES: usize = 4 * 1024 * 1024;
/// Maximum response body / file size for navigation manifests, OPML, and declarative responses (2 MiB).
pub const MAX_NAV_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_OPML_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_DECLARATIVE_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
/// Maximum size of a Tier-2 declarative feed descriptor (256 KiB).
pub const MAX_DECLARATIVE_DESCRIPTOR_BYTES: usize = 256 * 1024;
/// Maximum response body / single file size for board protocol payloads (16 MiB).
pub const MAX_BOARD_BYTES: usize = 16 * 1024 * 1024;
/// Maximum total decompressed size for local board ZIP packages (64 MiB).
pub const MAX_BOARD_ZIP_UNCOMPRESSED_BYTES: usize = 64 * 1024 * 1024;
/// Maximum number of entries allowed in a local board ZIP archive.
pub const MAX_BOARD_ZIP_ENTRIES: usize = 512;
/// Maximum HTTP redirect hops allowed.
pub const MAX_REDIRECT_HOPS: usize = 5;

/// Validate a source URL (feed, remote nav manifest, declarative feed, or redirect hop).
/// Enforces `https://` scheme, exempting loopback hosts (`127.0.0.1`, `localhost`, `::1`).
pub fn validate_source_url(raw: &str) -> Result<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(InfoError::InvalidUrl("URL must not be empty".to_string()));
    }
    let parsed = Url::parse(trimmed)
        .map_err(|e| InfoError::InvalidUrl(format!("invalid URL '{trimmed}': {e}")))?;

    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" if is_loopback(&parsed) => Ok(parsed),
        scheme => Err(InfoError::InvalidUrl(format!(
            "source URL must use https:// (loopback http:// exempt), got '{scheme}://'"
        ))),
    }
}

/// Validate an external link URL (item link, embedded markdown/HTML link, nav entry URL).
/// Only allows `http://` and `https://`.
pub fn validate_external_url(raw: &str) -> Result<Url> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(InfoError::InvalidUrl("URL must not be empty".to_string()));
    }
    let parsed = Url::parse(trimmed)
        .map_err(|e| InfoError::InvalidUrl(format!("invalid URL '{trimmed}': {e}")))?;

    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        scheme => Err(InfoError::InvalidUrl(format!(
            "disallowed URL scheme '{scheme}': only http:// and https:// are permitted"
        ))),
    }
}

/// Resolve a possibly relative URL against an optional base URL, then validate that the
/// resulting URL uses `http://` or `https://`.
pub fn resolve_and_validate_external_url(raw: &str, base_url: Option<&Url>) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Reject obvious dangerous schemes before join attempts
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("data:")
        || lower.starts_with("vbscript:")
        || lower.starts_with("file:")
        || lower.starts_with("shell:")
    {
        return None;
    }

    let resolved = match Url::parse(trimmed) {
        Ok(abs) => abs,
        Err(_) => base_url?.join(trimmed).ok()?,
    };

    match resolved.scheme() {
        "http" | "https" => Some(resolved.to_string()),
        _ => None,
    }
}

/// Check if a parsed URL targets a loopback host (`localhost`, `127.0.0.1`, `::1`).
pub fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(Host::Ipv4(ip)) => ip.is_loopback(),
        Some(Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

/// Normalize a URL for deduplication: lowercase scheme/host, strip fragment,
/// strip common tracking query params (`utm_*`, `fbclid`, `gclid`, `spm`, `ref`, `from`).
pub fn normalize_url_for_dedup(raw: &str) -> Option<String> {
    let mut parsed = Url::parse(raw.trim()).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    parsed.set_fragment(None);

    let kept_pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .filter(|(k, _)| {
            let lk = k.to_ascii_lowercase();
            !lk.starts_with("utm_")
                && !matches!(
                    lk.as_str(),
                    "fbclid" | "gclid" | "mc_cid" | "mc_eid" | "spm" | "igshid"
                )
        })
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();

    if kept_pairs.is_empty() {
        parsed.set_query(None);
    } else {
        let mut pairs = parsed.query_pairs_mut();
        pairs.clear();
        for (k, v) in kept_pairs {
            pairs.append_pair(&k, &v);
        }
    }

    let mut out = parsed.to_string();
    if out.ends_with('/') && parsed.path() != "/" {
        out.pop();
    }
    Some(out)
}

/// Compute SHA-256 hex digest of bytes.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// Compute a short 12-hex-char SHA-256 prefix for native source IDs.
pub fn short_hash(input: &str) -> String {
    sha256_hex(input.as_bytes())[..12].to_string()
}

/// Generate a native source ID (`feed:<hash12>`, `nav:<hash12>`, `decl:<hash12>`).
pub fn native_source_id(prefix: &str, key: &str) -> String {
    format!("{prefix}:{}", short_hash(key))
}

/// Generate a plugin source ID (`plugin:<plugin_id>/<source_id>`).
pub fn plugin_source_id(plugin_id: &str, source_id: &str) -> String {
    format!("plugin:{plugin_id}/{source_id}")
}

/// 3-tier stable deduplication key for a feed item (§4.3):
/// 1. Non-empty `guid`/`id`
/// 2. Normalized `url` (stripping `utm_*` and common tracking params)
/// 3. `sha256(title + published_at/summary)`
pub fn compute_stable_item_key(
    guid: Option<&str>,
    url: &str,
    title: &str,
    published_at: Option<i64>,
    summary: &str,
) -> String {
    if let Some(g) = guid.map(str::trim).filter(|s| !s.is_empty()) {
        return if g.len() <= 160 && !g.contains('\n') && !g.contains('\r') {
            g.to_string()
        } else {
            format!("guid:{}", sha256_hex(g.as_bytes()))
        };
    }

    if let Some(norm) = normalize_url_for_dedup(url) {
        return format!("url:{}", sha256_hex(norm.as_bytes()));
    }

    let fallback_seed = match published_at {
        Some(ts) => format!("{}\0{}", title.trim(), ts),
        None => format!("{}\0{}", title.trim(), summary.trim()),
    };
    format!("hash:{}", sha256_hex(fallback_seed.as_bytes()))
}

/// Check payload size against a hard limit.
pub fn check_payload_size(actual: usize, limit: usize) -> Result<()> {
    if actual > limit {
        Err(InfoError::PayloadTooLarge { limit, actual })
    } else {
        Ok(())
    }
}
