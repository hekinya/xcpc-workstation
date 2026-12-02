use std::collections::HashSet;

use quick_xml::Reader;
use quick_xml::events::Event;
use serde::{Deserialize, Serialize};

use crate::encoding::decode_bytes;
use crate::error::{InfoError, Result};
use crate::feed::unescape_xml_lenient;
use crate::model::{InfoSource, SourceKind};
use crate::security::{MAX_OPML_BYTES, check_payload_size, validate_source_url};

/// A single validated RSS/Atom feed outline parsed from an OPML 2.0 document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OpmlOutline {
    pub title: String,
    pub xml_url: String,
    pub html_url: Option<String>,
}

/// Result of parsing an OPML 2.0 file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParsedOpml {
    pub outlines: Vec<OpmlOutline>,
    pub skipped_duplicates: usize,
    pub warnings: Vec<String>,
}

/// Parse an OPML 2.0 document (<= 2 MiB), deduplicating by `xmlUrl` and validating HTTPS URLs.
pub fn parse_opml(bytes: &[u8]) -> Result<ParsedOpml> {
    check_payload_size(bytes.len(), MAX_OPML_BYTES)?;

    let text = decode_bytes(bytes, None);
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err(InfoError::Parse("empty OPML payload".to_string()));
    }

    let mut reader = Reader::from_str(trimmed);
    reader.config_mut().check_end_names = false;

    let mut opml_seen = false;
    let mut seen_urls: HashSet<String> = HashSet::new();
    let mut result = ParsedOpml::default();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                if tag == "opml" {
                    opml_seen = true;
                } else if tag == "outline" {
                    let mut xml_url = None;
                    let mut html_url = None;
                    let mut text_attr = None;
                    let mut title_attr = None;

                    for attr in e.attributes().flatten() {
                        let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                        let val = unescape_xml_lenient(&String::from_utf8_lossy(&attr.value));
                        let val = val.trim().to_string();
                        if val.is_empty() {
                            continue;
                        }
                        match key.as_str() {
                            "xmlurl" => xml_url = Some(val),
                            "htmlurl" => html_url = Some(val),
                            "text" => text_attr = Some(val),
                            "title" => title_attr = Some(val),
                            _ => {}
                        }
                    }

                    let Some(raw_url) = xml_url else {
                        continue; // Folder/category outline without xmlUrl
                    };

                    let validated = match validate_source_url(&raw_url) {
                        Ok(u) => u.to_string(),
                        Err(err) => {
                            result
                                .warnings
                                .push(format!("OPML outline skipped ('{raw_url}'): {err}"));
                            continue;
                        }
                    };

                    if !seen_urls.insert(validated.clone()) {
                        result.skipped_duplicates += 1;
                        continue;
                    }

                    let title = title_attr
                        .or(text_attr)
                        .unwrap_or_else(|| validated.clone());

                    result.outlines.push(OpmlOutline {
                        title,
                        xml_url: validated,
                        html_url,
                    });
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(InfoError::Xml(format!("invalid OPML XML: {e}"))),
            _ => {}
        }
    }

    if !opml_seen {
        return Err(InfoError::Parse(
            "document does not contain an <opml> root element".to_string(),
        ));
    }

    Ok(result)
}

/// Export native `feed_url` sources as an OPML 2.0 XML document.
/// Non-`feed_url` sources (plugin feeds, declarative feeds, nav sources) are excluded per §5.1 A.
pub fn export_opml(sources: &[InfoSource], title: &str) -> String {
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<opml version=\"2.0\">\n  <head>\n    <title>",
    );
    out.push_str(&escape_xml_text(title));
    out.push_str("</title>\n  </head>\n  <body>\n");

    for src in sources {
        if src.kind != SourceKind::FeedUrl {
            continue;
        }
        let Some(ref url) = src.url else {
            continue;
        };
        let esc_name = escape_xml_attr(&src.name.default_text());
        let esc_url = escape_xml_attr(url);
        out.push_str(&format!(
            "    <outline type=\"rss\" text=\"{esc_name}\" title=\"{esc_name}\" xmlUrl=\"{esc_url}\" />\n"
        ));
    }

    out.push_str("  </body>\n</opml>\n");
    out
}

fn escape_xml_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn escape_xml_attr(s: &str) -> String {
    escape_xml_text(s)
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}
