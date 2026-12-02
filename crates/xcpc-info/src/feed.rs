use quick_xml::Reader;
use quick_xml::events::Event;
use serde::Deserialize;
use url::Url;

use crate::date::parse_timestamp;
use crate::encoding::decode_bytes;
use crate::error::{InfoError, Result};
use crate::model::{ContentFormat, FeedItemInput};
use crate::security::{MAX_FEED_BYTES, check_payload_size, resolve_and_validate_external_url};

/// Result of parsing a Tier-1 standard feed (RSS 2.0, Atom 1.0, or JSON Feed 1.1).
#[derive(Debug, Clone, Default)]
pub struct ParsedFeed {
    pub title: Option<String>,
    pub link: Option<String>,
    pub items: Vec<FeedItemInput>,
    pub warnings: Vec<String>,
}

/// Auto-sniff and parse RSS 2.0, Atom 1.0, or JSON Feed 1.1 bytes.
pub fn parse_feed(
    bytes: &[u8],
    content_type: Option<&str>,
    feed_url: Option<&str>,
) -> Result<ParsedFeed> {
    check_payload_size(bytes.len(), MAX_FEED_BYTES)?;

    let text = decode_bytes(bytes, content_type);
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err(InfoError::Parse("empty feed payload".to_string()));
    }

    let is_json = content_type
        .map(|ct| {
            let l = ct.to_ascii_lowercase();
            l.contains("application/feed+json") || l.contains("application/json")
        })
        .unwrap_or(false)
        || trimmed.starts_with('{');

    if is_json {
        parse_json_feed(trimmed, feed_url)
    } else {
        parse_xml_feed(trimmed, feed_url)
    }
}

#[derive(Debug, Deserialize)]
struct JsonFeedDoc {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    home_page_url: Option<String>,
    #[serde(default)]
    feed_url: Option<String>,
    #[serde(default)]
    items: Vec<JsonFeedItem>,
}

#[derive(Debug, Deserialize)]
struct JsonFeedAuthor {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct JsonFeedItem {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    external_url: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    content_html: Option<String>,
    #[serde(default)]
    content_text: Option<String>,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    date_published: Option<String>,
    #[serde(default)]
    date_modified: Option<String>,
    #[serde(default)]
    authors: Vec<JsonFeedAuthor>,
    #[serde(default)]
    author: Option<JsonFeedAuthor>,
    #[serde(default)]
    tags: Vec<String>,
}

fn parse_json_feed(text: &str, feed_url: Option<&str>) -> Result<ParsedFeed> {
    let doc: JsonFeedDoc = serde_json::from_str(text)?;
    let base_url = doc
        .home_page_url
        .as_deref()
        .or(doc.feed_url.as_deref())
        .or(feed_url)
        .and_then(|u| Url::parse(u).ok());

    let mut parsed = ParsedFeed {
        title: doc
            .title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
        link: doc.home_page_url.clone(),
        items: Vec::with_capacity(doc.items.len()),
        warnings: Vec::new(),
    };

    for (idx, item) in doc.items.into_iter().enumerate() {
        let raw_url = item
            .url
            .as_deref()
            .or(item.external_url.as_deref())
            .unwrap_or("");
        let Some(url) = resolve_and_validate_external_url(raw_url, base_url.as_ref()) else {
            parsed.warnings.push(format!(
                "json feed item #{idx} skipped: missing or invalid URL '{raw_url}'"
            ));
            continue;
        };

        let title = item
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| url.clone());

        let author = item
            .authors
            .into_iter()
            .filter_map(|a| a.name)
            .map(|s| s.trim().to_string())
            .find(|s| !s.is_empty())
            .or_else(|| {
                item.author
                    .and_then(|a| a.name)
                    .filter(|s| !s.trim().is_empty())
            });

        let published_at = item
            .date_published
            .as_deref()
            .and_then(parse_timestamp)
            .or_else(|| item.date_modified.as_deref().and_then(parse_timestamp));

        let (content, content_format) =
            if let Some(html) = item.content_html.filter(|s| !s.trim().is_empty()) {
                (Some(html), ContentFormat::Html)
            } else if let Some(txt) = item.content_text.filter(|s| !s.trim().is_empty()) {
                (Some(txt), ContentFormat::Text)
            } else {
                (None, ContentFormat::Html)
            };

        parsed.items.push(FeedItemInput {
            id: item.id,
            title,
            url,
            author,
            published_at,
            summary: item.summary,
            content,
            content_format,
            tags: item
                .tags
                .into_iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect(),
        });
    }

    Ok(parsed)
}

#[derive(Debug, Default)]
struct RawXmlItem {
    id: Option<String>,
    title: Option<String>,
    link: Option<String>,
    link_priority: u8,
    author: Option<String>,
    published: Option<String>,
    updated: Option<String>,
    summary: Option<String>,
    content: Option<String>,
    content_is_text: bool,
    tags: Vec<String>,
}

fn parse_xml_feed(text: &str, feed_url: Option<&str>) -> Result<ParsedFeed> {
    let mut reader = Reader::from_str(text);
    // Tolerant XML handling for legacy/malformed feeds
    reader.config_mut().check_end_names = false;
    reader.config_mut().trim_text(false);

    let mut stack: Vec<String> = Vec::new();
    let mut is_atom = false;
    let mut root_seen = false;

    let mut channel_title: Option<String> = None;
    let mut channel_link: Option<String> = None;
    let mut raw_items: Vec<RawXmlItem> = Vec::new();
    let mut current_item: Option<RawXmlItem> = None;
    let mut current_text = String::new();
    let mut current_content_type: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = local_tag_name(e.name().as_ref());
                let full_name = full_tag_name(e.name().as_ref());

                if !root_seen {
                    root_seen = true;
                    if name == "feed" {
                        is_atom = true;
                    } else if name != "rss" && name != "rdf" {
                        return Err(InfoError::Xml(format!(
                            "unrecognized feed root element <{name}>"
                        )));
                    }
                }

                if (is_atom && name == "entry") || (!is_atom && name == "item") {
                    current_item = Some(RawXmlItem::default());
                } else if is_atom && name == "link" {
                    handle_atom_link(&e, &mut current_item, &mut channel_link);
                } else if is_atom && name == "category" {
                    if let Some(item) = current_item.as_mut()
                        && let Some(term) =
                            attr_value(&e, b"term").or_else(|| attr_value(&e, b"label"))
                        && !term.trim().is_empty()
                    {
                        item.tags.push(term.trim().to_string());
                    }
                } else if name == "content" || name == "summary" {
                    current_content_type = attr_value(&e, b"type");
                }

                stack.push(full_name);
                current_text.clear();
            }
            Ok(Event::Empty(e)) => {
                let name = local_tag_name(e.name().as_ref());
                if is_atom && name == "link" {
                    handle_atom_link(&e, &mut current_item, &mut channel_link);
                } else if is_atom
                    && name == "category"
                    && let Some(item) = current_item.as_mut()
                    && let Some(term) = attr_value(&e, b"term").or_else(|| attr_value(&e, b"label"))
                    && !term.trim().is_empty()
                {
                    item.tags.push(term.trim().to_string());
                }
            }
            Ok(Event::Text(e)) => {
                let decoded = String::from_utf8_lossy(e.as_ref());
                current_text.push_str(&unescape_xml_lenient(&decoded));
            }
            // quick-xml >= 0.38 reports entity references (`&lt;`, `&#38;`, …) as
            // separate events instead of folding them into `Text`.
            Ok(Event::GeneralRef(e)) => {
                let name = String::from_utf8_lossy(e.as_ref());
                match decode_entity(&name) {
                    Some(decoded) => current_text.push_str(&decoded),
                    None => {
                        current_text.push('&');
                        current_text.push_str(&name);
                        current_text.push(';');
                    }
                }
            }
            Ok(Event::CData(e)) => {
                current_text.push_str(&String::from_utf8_lossy(e.as_ref()));
            }
            Ok(Event::End(e)) => {
                let name = local_tag_name(e.name().as_ref());
                let full_name = full_tag_name(e.name().as_ref());
                let parent = if stack.len() >= 2 {
                    stack[stack.len() - 2].as_str()
                } else {
                    ""
                };

                let val = current_text.trim().to_string();

                if (is_atom && name == "entry") || (!is_atom && name == "item") {
                    if let Some(item) = current_item.take() {
                        raw_items.push(item);
                    }
                } else if let Some(item) = current_item.as_mut() {
                    if !val.is_empty() {
                        match (is_atom, full_name.as_str(), name.as_str()) {
                            (_, _, "title") if item.title.is_none() => {
                                item.title = Some(val);
                            }
                            (false, _, "link") if item.link.is_none() => {
                                item.link = Some(val);
                            }
                            (false, _, "guid") | (true, _, "id") => {
                                item.id = Some(val);
                            }
                            (_, "dc:creator", _) | (false, _, "author")
                                if item.author.is_none() =>
                            {
                                item.author = Some(val);
                            }
                            (true, _, "name")
                                if parent.ends_with("author") && item.author.is_none() =>
                            {
                                item.author = Some(val);
                            }
                            (false, _, "pubdate") | (_, "dc:date", _) | (true, _, "published") => {
                                item.published = Some(val);
                            }
                            (true, _, "updated") => {
                                item.updated = Some(val);
                            }
                            (false, "content:encoded", _) => {
                                item.content = Some(val);
                                item.content_is_text = false;
                            }
                            (false, _, "description") => {
                                item.summary = Some(val);
                            }
                            (true, _, "content") => {
                                item.content_is_text = current_content_type
                                    .as_deref()
                                    .map(|t| t.eq_ignore_ascii_case("text"))
                                    .unwrap_or(false);
                                item.content = Some(val);
                            }
                            (true, _, "summary") => {
                                item.summary = Some(val);
                            }
                            (false, _, "category") => {
                                item.tags.push(val);
                            }
                            _ => {}
                        }
                    }
                } else if !val.is_empty() {
                    // Feed/channel level metadata
                    if name == "title"
                        && channel_title.is_none()
                        && (parent == "channel" || parent == "feed")
                    {
                        channel_title = Some(val);
                    } else if !is_atom
                        && name == "link"
                        && channel_link.is_none()
                        && parent == "channel"
                    {
                        channel_link = Some(val);
                    }
                }

                current_text.clear();
                current_content_type = None;
                stack.pop();
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                // If we already parsed items, tolerate trailing garbage
                if !raw_items.is_empty() {
                    break;
                }
                return Err(InfoError::Xml(e.to_string()));
            }
            _ => {}
        }
    }

    if !root_seen {
        return Err(InfoError::Xml("no XML root element found".to_string()));
    }

    let base_url = channel_link
        .as_deref()
        .or(feed_url)
        .and_then(|u| Url::parse(u).ok());

    let mut parsed = ParsedFeed {
        title: channel_title,
        link: channel_link,
        items: Vec::with_capacity(raw_items.len()),
        warnings: Vec::new(),
    };

    for (idx, item) in raw_items.into_iter().enumerate() {
        let raw_link = item.link.as_deref().unwrap_or("");
        let Some(url) = resolve_and_validate_external_url(raw_link, base_url.as_ref()) else {
            parsed.warnings.push(format!(
                "xml feed item #{idx} skipped: missing or invalid URL '{raw_link}'"
            ));
            continue;
        };

        let title = item
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| url.clone());

        let published_at = item
            .published
            .as_deref()
            .and_then(parse_timestamp)
            .or_else(|| item.updated.as_deref().and_then(parse_timestamp));

        let content_format = if item.content_is_text {
            ContentFormat::Text
        } else {
            ContentFormat::Html
        };

        // In RSS 2.0, if content:encoded is absent, description often holds the full HTML body.
        let (summary, content) = match (item.summary, item.content) {
            (s, Some(c)) => (s, Some(c)),
            (Some(s), None) => (None, Some(s)),
            (None, None) => (None, None),
        };

        parsed.items.push(FeedItemInput {
            id: item.id,
            title,
            url,
            author: item.author,
            published_at,
            summary,
            content,
            content_format,
            tags: item.tags,
        });
    }

    Ok(parsed)
}

fn handle_atom_link(
    e: &quick_xml::events::BytesStart<'_>,
    current_item: &mut Option<RawXmlItem>,
    channel_link: &mut Option<String>,
) {
    let Some(href) = attr_value(e, b"href") else {
        return;
    };
    let rel = attr_value(e, b"rel")
        .unwrap_or_else(|| "alternate".to_string())
        .to_ascii_lowercase();

    let priority = match rel.as_str() {
        "alternate" => 3,
        "related" | "via" => 1,
        "self" | "enclosure" => 0,
        _ => 1,
    };

    if let Some(item) = current_item.as_mut() {
        if priority > item.link_priority || item.link.is_none() {
            item.link = Some(href);
            item.link_priority = priority;
        }
    } else if rel == "alternate" || channel_link.is_none() {
        *channel_link = Some(href);
    }
}

fn attr_value(e: &quick_xml::events::BytesStart<'_>, key: &[u8]) -> Option<String> {
    for attr in e.attributes().flatten() {
        if attr.key.as_ref().eq_ignore_ascii_case(key) {
            let raw = String::from_utf8_lossy(&attr.value);
            return Some(unescape_xml_lenient(&raw));
        }
    }
    None
}

fn local_tag_name(raw: &[u8]) -> String {
    let s = String::from_utf8_lossy(raw);
    s.rsplit(':').next().unwrap_or(&s).to_ascii_lowercase()
}

fn full_tag_name(raw: &[u8]) -> String {
    String::from_utf8_lossy(raw).to_ascii_lowercase()
}

pub(crate) fn unescape_xml_lenient(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after = &rest[amp + 1..];
        if let Some(semi) = after.find(';') {
            let entity = &after[..semi];
            if let Some(decoded) = decode_entity(entity) {
                out.push_str(&decoded);
                rest = &after[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = after;
    }
    out.push_str(rest);
    out
}

fn decode_entity(entity: &str) -> Option<String> {
    match entity {
        "amp" => Some("&".to_string()),
        "lt" => Some("<".to_string()),
        "gt" => Some(">".to_string()),
        "quot" => Some("\"".to_string()),
        "apos" => Some("'".to_string()),
        "nbsp" => Some(" ".to_string()),
        "mdash" => Some("—".to_string()),
        "ndash" => Some("–".to_string()),
        "ldquo" => Some("“".to_string()),
        "rdquo" => Some("”".to_string()),
        "lsquo" => Some("‘".to_string()),
        "rsquo" => Some("’".to_string()),
        "hellip" => Some("…".to_string()),
        "copy" => Some("©".to_string()),
        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
            u32::from_str_radix(&entity[2..], 16)
                .ok()
                .and_then(char::from_u32)
                .map(|c| c.to_string())
        }
        _ if entity.starts_with('#') => entity[1..]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string()),
        _ => None,
    }
}
