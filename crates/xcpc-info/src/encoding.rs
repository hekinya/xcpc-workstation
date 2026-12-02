use encoding_rs::{Encoding, GB18030, UTF_8};

/// Decode raw HTTP or file bytes to UTF-8 String with encoding sniffing:
/// 1. BOM (UTF-8 / UTF-16LE / UTF-16BE)
/// 2. HTTP `Content-Type` `charset=...`
/// 3. XML `<?xml ... encoding="..."?>` or HTML `<meta charset="...">`
/// 4. Strict UTF-8 check
/// 5. Fallback to GB18030 (superset of GBK / GB2312) for legacy Chinese sites.
pub fn decode_bytes(bytes: &[u8], content_type: Option<&str>) -> String {
    if bytes.is_empty() {
        return String::new();
    }

    // 1. BOM check
    if let Some((enc, bom_len)) = Encoding::for_bom(bytes) {
        let (decoded, _, _) = enc.decode(&bytes[bom_len..]);
        return decoded.into_owned();
    }

    // 2. Content-Type header charset
    if let Some(ct) = content_type
        && let Some(charset) = extract_charset_from_header(ct)
        && let Some(enc) = Encoding::for_label(charset.as_bytes())
    {
        if enc == UTF_8 {
            if let Ok(s) = std::str::from_utf8(bytes) {
                return s.to_string();
            }
        } else {
            let (decoded, _, _) = enc.decode(bytes);
            return decoded.into_owned();
        }
    }

    // 3. Sniff XML declaration / HTML meta charset in first 2048 bytes
    let head = &bytes[..bytes.len().min(2048)];
    if let Some(charset) = sniff_markup_charset(head)
        && let Some(enc) = Encoding::for_label(charset.as_bytes())
    {
        if enc == UTF_8 {
            if let Ok(s) = std::str::from_utf8(bytes) {
                return s.to_string();
            }
        } else {
            let (decoded, _, _) = enc.decode(bytes);
            return decoded.into_owned();
        }
    }

    // 4. Valid UTF-8
    if let Ok(s) = std::str::from_utf8(bytes) {
        return s.to_string();
    }

    // 5. Fallback to GB18030 (covers GBK / GB2312)
    let (decoded, _, had_errors) = GB18030.decode(bytes);
    if !had_errors {
        return decoded.into_owned();
    }

    // Final lossy UTF-8 fallback
    String::from_utf8_lossy(bytes).into_owned()
}

fn extract_charset_from_header(content_type: &str) -> Option<String> {
    for part in content_type.split(';').skip(1) {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=')
            && k.trim().eq_ignore_ascii_case("charset")
        {
            let val = v.trim().trim_matches('"').trim_matches('\'');
            if !val.is_empty() {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn sniff_markup_charset(head: &[u8]) -> Option<String> {
    let ascii = String::from_utf8_lossy(head);
    let lower = ascii.to_ascii_lowercase();

    // <?xml version="1.0" encoding="gbk"?>
    if let Some(xml_start) = lower.find("<?xml")
        && let Some(xml_end) = lower[xml_start..].find("?>")
    {
        let decl = &ascii[xml_start..xml_start + xml_end];
        if let Some(enc) = extract_attr_value(decl, "encoding") {
            return Some(enc);
        }
    }

    // <meta charset="gbk"> or <meta http-equiv="content-type" content="text/html; charset=gbk">
    if let Some(idx) = lower.find("charset=") {
        let rest = &ascii[idx + "charset=".len()..];
        let rest = rest.trim_start_matches(['"', '\'', ' ']);
        let end = rest
            .find(['"', '\'', ';', '>', ' ', '\t', '\r', '\n'])
            .unwrap_or(rest.len());
        let val = rest[..end].trim();
        if !val.is_empty() {
            return Some(val.to_string());
        }
    }

    None
}

fn extract_attr_value(snippet: &str, attr: &str) -> Option<String> {
    let lower = snippet.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let pos = lower.find(&needle)?;
    let rest = snippet[pos + needle.len()..].trim_start();
    let quote = rest.chars().next()?;
    if quote == '"' || quote == '\'' {
        let inner = &rest[1..];
        let end = inner.find(quote)?;
        let val = inner[..end].trim();
        if !val.is_empty() {
            return Some(val.to_string());
        }
    }
    None
}
