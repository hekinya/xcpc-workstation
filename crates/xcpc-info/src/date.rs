use std::time::{SystemTime, UNIX_EPOCH};

use chrono::{DateTime, NaiveDate, NaiveDateTime, TimeZone, Utc};

/// Return current Unix timestamp in seconds.
pub fn now_unix_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Parse flexible date/timestamp strings commonly found in RSS, Atom, JSON Feed,
/// and HTML/JSON announcements:
/// - Unix seconds (integer string, e.g. `"1700000000"`)
/// - RFC 3339 / ISO 8601 (`2026-01-15T12:30:00Z`, `2026-01-15T20:30:00+08:00`)
/// - RFC 2822 (`Mon, 15 Jan 2026 12:30:00 GMT`, `Mon, 15 Jan 2026 20:30:00 +0800`)
/// - Common naive date/datetime formats (`YYYY-MM-DD HH:MM:SS`, `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY.MM.DD`)
pub fn parse_timestamp(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }

    // Pure integer: Unix seconds (or milliseconds if >= 10^12)
    if s.bytes().all(|b| b.is_ascii_digit())
        && let Ok(val) = s.parse::<i64>()
    {
        if val >= 1_000_000_000_000 {
            return Some(val / 1000);
        }
        if val >= 100_000_000 {
            return Some(val);
        }
    }

    // RFC 3339 / ISO 8601
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp());
    }

    // RFC 2822 (normalize common timezone abbreviations like UT/GMT/UTC/CST)
    if let Ok(dt) = DateTime::parse_from_rfc2822(s) {
        return Some(dt.timestamp());
    }
    let rfc2822_fixed = normalize_rfc2822_tz(s);
    if let Ok(dt) = DateTime::parse_from_rfc2822(&rfc2822_fixed) {
        return Some(dt.timestamp());
    }
    // Tolerate RFC 2822 with mismatched or omitted weekday prefix (common in hand-rolled RSS feeds)
    let without_weekday = rfc2822_fixed
        .split_once(',')
        .map(|(_, rest)| rest.trim())
        .unwrap_or(rfc2822_fixed.as_str());
    for fmt in [
        "%d %b %Y %H:%M:%S %z",
        "%d %b %Y %H:%M %z",
        "%d %B %Y %H:%M:%S %z",
    ] {
        if let Ok(dt) = DateTime::parse_from_str(without_weekday, fmt) {
            return Some(dt.timestamp());
        }
    }

    // ISO-like with space instead of T and timezone
    for fmt in [
        "%Y-%m-%d %H:%M:%S %z",
        "%Y-%m-%d %H:%M:%S%z",
        "%Y/%m/%d %H:%M:%S %z",
        "%Y-%m-%dT%H:%M:%S%z",
    ] {
        if let Ok(dt) = DateTime::parse_from_str(s, fmt) {
            return Some(dt.timestamp());
        }
    }

    // Naive date-time formats (interpreted as UTC)
    for fmt in [
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y/%m/%d %H:%M:%S",
        "%Y/%m/%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%dT%H:%M",
    ] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(Utc.from_utc_datetime(&ndt).timestamp());
        }
    }

    // Date-only formats
    for fmt in ["%Y-%m-%d", "%Y/%m/%d", "%Y.%m.%d"] {
        if let Ok(nd) = NaiveDate::parse_from_str(s, fmt) {
            let ndt = nd.and_hms_opt(0, 0, 0)?;
            return Some(Utc.from_utc_datetime(&ndt).timestamp());
        }
    }

    None
}

fn normalize_rfc2822_tz(s: &str) -> String {
    if let Some(stripped) = s.strip_suffix(" UTC") {
        format!("{stripped} +0000")
    } else if let Some(stripped) = s.strip_suffix(" GMT") {
        format!("{stripped} +0000")
    } else if let Some(stripped) = s.strip_suffix(" CST") {
        format!("{stripped} +0800")
    } else if let Some(stripped) = s.strip_suffix(" EST") {
        format!("{stripped} -0500")
    } else if let Some(stripped) = s.strip_suffix(" PST") {
        format!("{stripped} -0800")
    } else {
        s.to_string()
    }
}
