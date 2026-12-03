use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

use crate::wiki_model::{
    WIKI_MAX_SNIPPET_DEPTH, WikiCodeBlock, WikiMathDiagnostic, WikiMathFormula, WikiSectionMeta,
    estimate_tokens, normalize_rel_path,
};
use crate::wiki_nav::resolve_relative_md;

/// URL scheme marking an image the parser refused to load (external or unsafe).
pub const BLOCKED_IMAGE_SCHEME: &str = "xcpc-blocked:";

/// Parsed YAML frontmatter fields extracted at byte offset 0.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WikiFrontmatter {
    pub title: Option<String>,
    pub tags: Vec<String>,
    pub redirects: Vec<String>,
    pub redirect_to: Option<String>,
    pub prerequisites: Vec<String>,
}

/// Context passed into the 5-stage Markdown parser.
pub struct WikiParseContext<'a> {
    pub pack_id: &'a str,
    pub pack_root: &'a Path,
    pub docs_dir: &'a str,
    pub rel_path: &'a str,
    pub nav_title: Option<&'a str>,
    pub snippets_base_paths: &'a [String],
    pub redirects: &'a HashMap<String, String>,
}

/// Single sliced section produced by Stage 5 for FTS5 indexing & MCP section serving.
#[derive(Debug, Clone)]
pub struct ParsedWikiChunk {
    pub section_id: String,
    pub heading: String,
    pub level: u8,
    pub heading_path: String,
    pub anchor: String,
    pub is_intro: bool,
    pub body_md: String,
    pub plain_text: String,
    pub code_text: String,
    pub code_languages: Vec<String>,
    pub est_tokens: usize,
}

/// Full output of the 5-stage Markdown pipeline.
#[derive(Debug, Clone)]
pub struct ParsedWikiDocument {
    pub title: String,
    pub first_h1: String,
    pub frontmatter: WikiFrontmatter,
    pub body_md: String,
    pub chunks: Vec<ParsedWikiChunk>,
    pub sections: Vec<WikiSectionMeta>,
    pub code_blocks: Vec<WikiCodeBlock>,
    pub math_formulas: Vec<WikiMathFormula>,
    pub math_diagnostics: Vec<WikiMathDiagnostic>,
    pub snippet_deps: Vec<String>,
    pub warnings: Vec<String>,
}

// ============================================================================
// Stage 1: Strict YAML Frontmatter Strip (byte offset 0 only)
// ============================================================================

/// Strip YAML frontmatter (`---`) or Python-Markdown `meta` headers strictly at byte offset 0
/// (after optional UTF-8 BOM).
pub fn strip_frontmatter(raw: &str) -> (WikiFrontmatter, &str) {
    let input = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let rest = if let Some(r) = input.strip_prefix("---\r\n") {
        r
    } else if let Some(r) = input.strip_prefix("---\n") {
        r
    } else {
        return strip_multimarkdown_meta(input);
    };

    // Find closing `---` on its own line
    let mut offset = 0usize;
    let mut closing_start = None;
    let mut body_start = None;
    for line in rest.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']).trim();
        if trimmed == "---" || trimmed == "..." {
            closing_start = Some(offset);
            body_start = Some(offset + line.len());
            break;
        }
        offset += line.len();
    }

    let (Some(c_start), Some(b_start)) = (closing_start, body_start) else {
        // Unclosed frontmatter: treat whole text as body
        return (WikiFrontmatter::default(), input);
    };

    let fm_text = &rest[..c_start];
    let body = &rest[b_start..];
    let fm = parse_frontmatter_yaml(fm_text);
    (fm, body)
}

/// Strip Python-Markdown `meta` extension headers at byte offset 0 (used by OI-wiki, e.g.
/// `author: ...`, `disqus: ...`, `pagetime: ...`, `title: ...` followed by a blank line).
fn strip_multimarkdown_meta(input: &str) -> (WikiFrontmatter, &str) {
    const KNOWN_META_KEYS: &[&str] = &[
        "author",
        "authors",
        "title",
        "tags",
        "tag",
        "disqus",
        "pagetime",
        "date",
        "redirects",
        "redirect_from",
        "redirect_to",
        "prerequisites",
        "prerequisite",
        "summary",
        "description",
        "comments",
        "status",
    ];

    let mut offset = 0usize;
    let mut header_end = 0usize;
    let mut body_start = None;
    let mut saw_first_key = false;

    for line in input.split_inclusive('\n') {
        let raw_line = line.trim_end_matches(['\r', '\n']);
        if raw_line.trim().is_empty() {
            if saw_first_key {
                header_end = offset;
                body_start = Some(offset + line.len());
            }
            break;
        }

        if raw_line.starts_with(' ') || raw_line.starts_with('\t') {
            if !saw_first_key {
                return (WikiFrontmatter::default(), input);
            }
            offset += line.len();
            continue;
        }

        let Some((k, _)) = raw_line.split_once(':') else {
            return (WikiFrontmatter::default(), input);
        };
        let key_valid = !k.is_empty()
            && k.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if !key_valid {
            return (WikiFrontmatter::default(), input);
        }

        if !saw_first_key {
            let key_lower = k.to_ascii_lowercase();
            if !KNOWN_META_KEYS.contains(&key_lower.as_str()) {
                return (WikiFrontmatter::default(), input);
            }
            saw_first_key = true;
        }

        offset += line.len();
    }

    if !saw_first_key {
        return (WikiFrontmatter::default(), input);
    }

    let Some(b_start) = body_start else {
        // Metadata block not separated by a blank line; only strip if EOF reached cleanly
        return (WikiFrontmatter::default(), input);
    };

    let fm_text = &input[..header_end];
    let body = &input[b_start..];
    let fm = parse_frontmatter_yaml(fm_text);
    (fm, body)
}

fn parse_frontmatter_yaml(yaml: &str) -> WikiFrontmatter {
    let mut fm = WikiFrontmatter::default();
    let lines: Vec<&str> = yaml.lines().collect();
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            match key.as_str() {
                "title" => {
                    let s = unquote_yaml(val);
                    if !s.is_empty() {
                        fm.title = Some(s);
                    }
                }
                "redirect_to" => {
                    let s = unquote_yaml(val);
                    if !s.is_empty() {
                        fm.redirect_to = Some(s);
                    }
                }
                "tags" | "tag" => {
                    let (items, next_i) = parse_yaml_list_value(val, &lines, i + 1);
                    fm.tags.extend(items);
                    i = next_i;
                    continue;
                }
                "redirects" | "redirect_from" => {
                    let (items, next_i) = parse_yaml_list_value(val, &lines, i + 1);
                    fm.redirects.extend(items);
                    i = next_i;
                    continue;
                }
                "prerequisites" | "prerequisite" => {
                    let (items, next_i) = parse_yaml_list_value(val, &lines, i + 1);
                    fm.prerequisites.extend(items);
                    i = next_i;
                    continue;
                }
                _ => {}
            }
        }
        i += 1;
    }
    fm
}

fn parse_yaml_list_value(inline: &str, lines: &[&str], mut next_i: usize) -> (Vec<String>, usize) {
    let mut items = Vec::new();
    let trimmed = inline.trim();
    if trimmed.starts_with('[') && trimmed.ends_with(']') {
        for part in trimmed[1..trimmed.len() - 1].split(',') {
            let s = unquote_yaml(part);
            if !s.is_empty() {
                items.push(s);
            }
        }
        return (items, next_i);
    }
    if !trimmed.is_empty() {
        let s = unquote_yaml(trimmed);
        if !s.is_empty() {
            items.push(s);
        }
        return (items, next_i);
    }
    while next_i < lines.len() {
        let l = lines[next_i];
        let t = l.trim();
        if t.is_empty() || t.starts_with('#') {
            next_i += 1;
            continue;
        }
        if let Some(rest) = t.strip_prefix('-') {
            let s = unquote_yaml(rest);
            if !s.is_empty() {
                items.push(s);
            }
            next_i += 1;
        } else {
            break;
        }
    }
    (items, next_i)
}

fn unquote_yaml(raw: &str) -> String {
    let t = raw.trim();
    if t.len() >= 2
        && ((t.starts_with('"') && t.ends_with('"')) || (t.starts_with('\'') && t.ends_with('\'')))
    {
        t[1..t.len() - 1].trim().to_string()
    } else {
        t.to_string()
    }
}

// ============================================================================
// Stage 2: `--8<--` Snippet Expansion (BEFORE block / code-fence parsing)
// ============================================================================

#[derive(Debug, Clone)]
pub struct SnippetExpansionResult {
    pub text: String,
    pub snippet_deps: Vec<String>,
    pub warnings: Vec<String>,
}

/// Expand `pymdownx.snippets` (`--8<--`) directives safely before block/fence parsing.
pub fn expand_snippets(
    input: &str,
    pack_root: &Path,
    docs_dir: &str,
    doc_rel_path: &str,
    snippets_base_paths: &[String],
) -> SnippetExpansionResult {
    let mut deps = Vec::new();
    let mut deps_seen = HashSet::new();
    let mut warnings = Vec::new();
    let mut visited = Vec::new();

    let canonical_root = match fs::canonicalize(pack_root) {
        Ok(p) => p,
        Err(_) => {
            return SnippetExpansionResult {
                text: input.to_string(),
                snippet_deps: Vec::new(),
                warnings: vec!["pack_root could not be canonicalized".to_string()],
            };
        }
    };

    // Allowed base directories (all canonicalized and verified inside pack_root)
    let mut base_dirs: Vec<PathBuf> = Vec::new();
    let doc_dir = {
        let base = if docs_dir == "." || docs_dir.is_empty() {
            canonical_root.clone()
        } else {
            canonical_root.join(docs_dir)
        };
        if let Some((parent, _)) = doc_rel_path.rsplit_once('/') {
            base.join(parent)
        } else {
            base
        }
    };
    if let Ok(c) = fs::canonicalize(&doc_dir)
        && c.starts_with(&canonical_root)
    {
        base_dirs.push(c);
    }
    for bp in snippets_base_paths {
        let cand = if bp == "." || bp.is_empty() {
            canonical_root.clone()
        } else {
            canonical_root.join(bp)
        };
        if let Ok(c) = fs::canonicalize(&cand)
            && c.starts_with(&canonical_root)
            && !base_dirs.contains(&c)
        {
            base_dirs.push(c);
        }
    }
    if !base_dirs.contains(&canonical_root) {
        base_dirs.push(canonical_root.clone());
    }

    let text = expand_snippets_recursive(
        input,
        &canonical_root,
        &base_dirs,
        &mut visited,
        0,
        &mut deps,
        &mut deps_seen,
        &mut warnings,
    );

    SnippetExpansionResult {
        text,
        snippet_deps: deps,
        warnings,
    }
}

#[allow(clippy::too_many_arguments)]
fn expand_snippets_recursive(
    input: &str,
    canonical_root: &Path,
    base_dirs: &[PathBuf],
    visited: &mut Vec<PathBuf>,
    depth: usize,
    deps: &mut Vec<String>,
    deps_seen: &mut HashSet<String>,
    warnings: &mut Vec<String>,
) -> String {
    let lines: Vec<&str> = input.lines().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        let leading_ws = &line[..line.len() - line.trim_start().len()];

        // Escaped literal `;--8<--` -> strip leading `;`
        if let Some(after_semi) = trimmed.strip_prefix(";--8<--") {
            out.push_str(leading_ws);
            out.push_str("--8<--");
            out.push_str(after_semi);
            out.push('\n');
            i += 1;
            continue;
        }

        // Multi-file block: standalone `--8<--`
        if trimmed == "--8<--" {
            i += 1;
            while i < lines.len() {
                let inner = lines[i].trim();
                if inner == "--8<--" {
                    i += 1;
                    break;
                }
                if inner.is_empty() || inner.starts_with(';') {
                    i += 1;
                    continue;
                }
                expand_single_spec(
                    inner,
                    leading_ws,
                    canonical_root,
                    base_dirs,
                    visited,
                    depth,
                    deps,
                    deps_seen,
                    warnings,
                    &mut out,
                );
                i += 1;
            }
            continue;
        }

        // Single-line: `--8<-- "spec"` or `--8<-- 'spec'`
        if let Some(rest) = trimmed.strip_prefix("--8<--") {
            let spec_raw = rest.trim();
            if (spec_raw.starts_with('"') && spec_raw.ends_with('"') && spec_raw.len() >= 2)
                || (spec_raw.starts_with('\'') && spec_raw.ends_with('\'') && spec_raw.len() >= 2)
            {
                let spec = &spec_raw[1..spec_raw.len() - 1];
                expand_single_spec(
                    spec,
                    leading_ws,
                    canonical_root,
                    base_dirs,
                    visited,
                    depth,
                    deps,
                    deps_seen,
                    warnings,
                    &mut out,
                );
                i += 1;
                continue;
            }
        }

        out.push_str(line);
        out.push('\n');
        i += 1;
    }

    out
}

#[allow(clippy::too_many_arguments)]
fn expand_single_spec(
    spec: &str,
    leading_ws: &str,
    canonical_root: &Path,
    base_dirs: &[PathBuf],
    visited: &mut Vec<PathBuf>,
    depth: usize,
    deps: &mut Vec<String>,
    deps_seen: &mut HashSet<String>,
    warnings: &mut Vec<String>,
    out: &mut String,
) {
    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return;
    }

    // Unconditionally forbid URL fetches
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("ftp://")
        || lower.starts_with("file://")
    {
        warnings.push(format!("blocked remote snippet URL: {trimmed}"));
        return;
    }

    if depth >= WIKI_MAX_SNIPPET_DEPTH {
        warnings.push(format!(
            "snippet include depth exceeded ({WIKI_MAX_SNIPPET_DEPTH}): {trimmed}"
        ));
        return;
    }

    let (file_part, selector) = parse_snippet_spec(trimmed);

    // Reject absolute paths outright
    if Path::new(file_part).is_absolute() || file_part.starts_with('/') {
        warnings.push(format!("blocked absolute snippet path: {file_part}"));
        return;
    }

    // Resolve against allowed base_dirs and strictly assert canonical path stays within canonical_root
    let mut resolved: Option<PathBuf> = None;
    for base in base_dirs {
        let cand = base.join(file_part);
        if let Ok(canon) = fs::canonicalize(&cand) {
            if canon.starts_with(canonical_root) && canon.is_file() {
                resolved = Some(canon);
                break;
            } else {
                warnings.push(format!("blocked snippet path traversal: {file_part}"));
                return;
            }
        }
    }

    let Some(canon_file) = resolved else {
        warnings.push(format!("snippet file not found or blocked: {file_part}"));
        return;
    };

    if visited.contains(&canon_file) {
        warnings.push(format!(
            "circular snippet include detected: {}",
            canon_file.display()
        ));
        return;
    }

    // Record relative dependency from pack_root
    if let Ok(rel) = canon_file.strip_prefix(canonical_root) {
        let norm = normalize_rel_path(&rel.to_string_lossy());
        if deps_seen.insert(norm.clone()) {
            deps.push(norm);
        }
    }

    let content = match fs::read_to_string(&canon_file) {
        Ok(c) => c,
        Err(e) => {
            warnings.push(format!("failed to read snippet '{file_part}': {e}"));
            return;
        }
    };

    let selected = apply_snippet_selector(&content, selector);

    visited.push(canon_file.clone());
    let mut nested_bases = Vec::with_capacity(base_dirs.len() + 1);
    if let Some(parent) = canon_file.parent() {
        nested_bases.push(parent.to_path_buf());
    }
    nested_bases.extend(base_dirs.iter().cloned());

    let expanded = expand_snippets_recursive(
        &selected,
        canonical_root,
        &nested_bases,
        visited,
        depth + 1,
        deps,
        deps_seen,
        warnings,
    );
    visited.pop();

    for line in expanded.lines() {
        if line.is_empty() {
            out.push('\n');
        } else {
            out.push_str(leading_ws);
            out.push_str(line);
            out.push('\n');
        }
    }
}

#[derive(Debug, Clone)]
enum SnippetSelector<'a> {
    All,
    Ranges(Vec<(Option<usize>, Option<usize>)>),
    Named(&'a str),
}

/// Split `file.cpp:1:5,8:9` or `file.cpp:section_name` into `(file_part, selector)`.
fn parse_snippet_spec(spec: &str) -> (&str, SnippetSelector<'_>) {
    // Handle Windows drive letter safely if ever encountered, though we reject absolute paths
    let Some(colon_idx) = spec.find(':') else {
        return (spec, SnippetSelector::All);
    };
    let file_part = &spec[..colon_idx];
    let sel = &spec[colon_idx + 1..];
    if sel.is_empty() {
        return (file_part, SnippetSelector::All);
    }

    // Check if `sel` consists exclusively of digits, `:`, `,`, `-`
    if sel
        .chars()
        .all(|c| c.is_ascii_digit() || c == ':' || c == ',')
    {
        let mut ranges = Vec::new();
        for part in sel.split(',') {
            let p = part.trim();
            if p.is_empty() {
                continue;
            }
            if let Some((a, b)) = p.split_once(':') {
                let start = if a.is_empty() {
                    None
                } else {
                    a.parse::<usize>().ok()
                };
                let end = if b.is_empty() {
                    None
                } else {
                    b.parse::<usize>().ok()
                };
                ranges.push((start, end));
            } else if let Ok(n) = p.parse::<usize>() {
                ranges.push((Some(n), Some(n)));
            }
        }
        return (file_part, SnippetSelector::Ranges(ranges));
    }

    (file_part, SnippetSelector::Named(sel))
}

fn apply_snippet_selector(content: &str, selector: SnippetSelector<'_>) -> String {
    let lines: Vec<&str> = content.lines().collect();
    match selector {
        SnippetSelector::All => lines
            .into_iter()
            .filter(|l| !is_section_marker_line(l))
            .collect::<Vec<_>>()
            .join("\n"),
        SnippetSelector::Ranges(ranges) => {
            let mut out = Vec::new();
            for (start, end) in ranges {
                let s = start.unwrap_or(1).max(1);
                let e = end.unwrap_or(lines.len()).min(lines.len());
                if s <= e && s <= lines.len() {
                    for line in &lines[s - 1..e] {
                        if !is_section_marker_line(line) {
                            out.push(*line);
                        }
                    }
                }
            }
            out.join("\n")
        }
        SnippetSelector::Named(name) => {
            let start_tag = format!("[start:{name}]");
            let end_tag = format!("[end:{name}]");
            let mut active = false;
            let mut out = Vec::new();
            for line in lines {
                if line.contains("--8<--") && line.contains(&start_tag) {
                    active = true;
                    continue;
                }
                if line.contains("--8<--") && line.contains(&end_tag) {
                    active = false;
                    continue;
                }
                if active && !is_section_marker_line(line) {
                    out.push(line);
                }
            }
            out.join("\n")
        }
    }
}

fn is_section_marker_line(line: &str) -> bool {
    line.contains("--8<--") && (line.contains("[start:") || line.contains("[end:"))
}

// ============================================================================
// Stage 3: Recursive Indentation State Machine (`!!!`/`???`/`???+`/`===`)
// ============================================================================

/// Transform MkDocs Material admonitions (`!!!`/`???`/`???+`) and tabbed blocks (`=== "Label"`)
/// using a deterministic recursive indentation state machine (no regex).
pub fn transform_admonitions_and_tabs(input: &str) -> String {
    let lines: Vec<&str> = input.lines().collect();
    let mut out = String::with_capacity(input.len() + 64);
    transform_lines_recursive(&lines, &mut out);
    out
}

fn transform_lines_recursive(lines: &[&str], out: &mut String) {
    let mut i = 0usize;
    let mut in_fence: Option<(char, usize)> = None;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim_start();

        // Track fenced code blocks so markers inside code are untouched
        if let Some((fc, flen)) = in_fence {
            if is_closing_fence(trimmed, fc, flen) {
                in_fence = None;
            }
            out.push_str(line);
            out.push('\n');
            i += 1;
            continue;
        }
        if let Some((fc, flen)) = detect_opening_fence(trimmed) {
            in_fence = Some((fc, flen));
            out.push_str(line);
            out.push('\n');
            i += 1;
            continue;
        }

        // Check for Tabbed block (`=== "Label"`) — group adjacent tabs automatically
        if parse_tab_header(line).is_some() {
            let mut tabs: Vec<(String, String)> = Vec::new();
            while i < lines.len() {
                if let Some(label) = parse_tab_header(lines[i]) {
                    i += 1;
                    let (body_lines, next_i) = collect_indented_block(lines, i);
                    i = next_i;
                    let mut inner_out = String::new();
                    let body_refs: Vec<&str> = body_lines.iter().map(String::as_str).collect();
                    transform_lines_recursive(&body_refs, &mut inner_out);
                    tabs.push((label, inner_out));
                    // Skip blank lines between adjacent tabs
                    let mut peek = i;
                    while peek < lines.len() && lines[peek].trim().is_empty() {
                        peek += 1;
                    }
                    if peek < lines.len() && parse_tab_header(lines[peek]).is_some() {
                        i = peek;
                        continue;
                    }
                    break;
                } else {
                    break;
                }
            }
            out.push_str("\n<!-- xcpc-tabs -->\n\n");
            for (label, body) in tabs {
                let safe_label = label.replace('"', "'").replace("--", "—");
                out.push_str(&format!("<!-- xcpc-tab label=\"{safe_label}\" -->\n\n"));
                out.push_str(&body);
                if !body.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str("\n<!-- /xcpc-tab -->\n\n");
            }
            out.push_str("<!-- /xcpc-tabs -->\n\n");
            continue;
        }

        // Check for Admonition (`!!!`, `???`, `???+`, including `???+note` without space)
        if let Some((kind, collapsible, open_default, title)) = parse_admonition_header(line) {
            i += 1;
            let (body_lines, next_i) = collect_indented_block(lines, i);
            i = next_i;
            let mut inner_out = String::new();
            let body_refs: Vec<&str> = body_lines.iter().map(String::as_str).collect();
            transform_lines_recursive(&body_refs, &mut inner_out);

            // Emit structural markers only (body unindented in between): the render stage
            // (`wiki_render`) rebuilds alerts / disclosures from them over the event stream, and
            // MCP section slices stay readable plain Markdown.
            let safe_title = title.replace('"', "'").replace("--", "—");
            let state = if !collapsible {
                "static"
            } else if open_default {
                "open"
            } else {
                "closed"
            };
            out.push_str(&format!(
                "\n<!-- xcpc-admonition kind=\"{kind}\" state=\"{state}\" title=\"{safe_title}\" -->\n\n"
            ));
            out.push_str(&inner_out);
            if !inner_out.ends_with('\n') {
                out.push('\n');
            }
            out.push_str("\n<!-- /xcpc-admonition -->\n\n");
            continue;
        }

        out.push_str(line);
        out.push('\n');
        i += 1;
    }
}

fn detect_opening_fence(trimmed: &str) -> Option<(char, usize)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        // Backtick info strings cannot contain backticks
        if first == '`' && trimmed[count..].contains('`') {
            return None;
        }
        Some((first, count))
    } else {
        None
    }
}

fn is_closing_fence(trimmed: &str, fc: char, min_len: usize) -> bool {
    let count = trimmed.chars().take_while(|&c| c == fc).count();
    count >= min_len && trimmed[count..].trim().is_empty()
}

fn parse_tab_header(line: &str) -> Option<String> {
    // Must not be indented by >= 4 spaces
    let leading_spaces = line.bytes().take_while(|&b| b == b' ').count();
    if leading_spaces >= 4 || line.starts_with('\t') {
        return None;
    }
    let trimmed = line.trim();
    let rest = trimmed.strip_prefix("===")?;
    let rest = rest.trim();
    if rest.len() >= 2
        && ((rest.starts_with('"') && rest.ends_with('"'))
            || (rest.starts_with('\'') && rest.ends_with('\'')))
    {
        Some(rest[1..rest.len() - 1].to_string())
    } else {
        None
    }
}

/// Parse `!!! note "Title"`, `??? warning "Title"`, `???+ note`, or `???+note "Title"`.
fn parse_admonition_header(line: &str) -> Option<(String, bool, bool, String)> {
    let leading_spaces = line.bytes().take_while(|&b| b == b' ').count();
    if leading_spaces >= 4 || line.starts_with('\t') {
        return None;
    }
    let trimmed = line.trim();
    let (collapsible, open_default, rest) = if let Some(r) = trimmed.strip_prefix("???+") {
        (true, true, r)
    } else if let Some(r) = trimmed.strip_prefix("???") {
        (true, false, r)
    } else {
        (false, true, trimmed.strip_prefix("!!!")?)
    };

    let rest = rest.trim_start();
    if rest.is_empty() {
        return None;
    }

    // Extract kind token (alphanumeric / `-` / `_`)
    let kind_end = rest
        .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
        .unwrap_or(rest.len());
    let kind = rest[..kind_end].trim().to_ascii_lowercase();
    if kind.is_empty()
        || !kind
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }

    let after_kind = rest[kind_end..].trim();
    // No explicit title: empty (the render stage decides what an untitled block shows).
    let title = if after_kind.is_empty() {
        String::new()
    } else if let Some(q) = extract_quoted_string(after_kind) {
        q
    } else {
        // Might have additional classes before quoted title, e.g. `!!! note inline "Title"`
        if let Some(q_start) = after_kind.find(['"', '\'']) {
            extract_quoted_string(&after_kind[q_start..]).unwrap_or_default()
        } else {
            String::new()
        }
    };

    Some((kind, collapsible, open_default, title))
}

fn extract_quoted_string(s: &str) -> Option<String> {
    let quote = s.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let mut out = String::new();
    let mut escaped = false;
    for ch in s[1..].chars() {
        if escaped {
            out.push(ch);
            escaped = false;
        } else if ch == '\\' {
            escaped = true;
        } else if ch == quote {
            return Some(out);
        } else {
            out.push(ch);
        }
    }
    None
}

/// Collect subsequent blank lines and lines indented by >= 4 spaces or 1 tab, stripping 1 indent level.
fn collect_indented_block(lines: &[&str], mut i: usize) -> (Vec<String>, usize) {
    let mut collected = Vec::new();
    while i < lines.len() {
        let line = lines[i];
        if line.trim().is_empty() {
            collected.push(String::new());
            i += 1;
            continue;
        }
        if let Some(stripped) = line.strip_prefix("    ") {
            collected.push(stripped.to_string());
            i += 1;
        } else if let Some(stripped) = line.strip_prefix('\t') {
            collected.push(stripped.to_string());
            i += 1;
        } else {
            break;
        }
    }
    while collected.last().is_some_and(String::is_empty) {
        collected.pop();
    }
    (collected, i)
}

// ============================================================================
// Stage 4: Math Delimiter Normalization + `mitex` Preamble + Isolated Fallback
// ============================================================================

/// Join each multi-line `$$ … $$` formula (outside fenced code) into one line. CommonMark reads a
/// display formula as inline content, so a formula line of only `=` or `-` would otherwise become a
/// setext heading underline (and a line starting with `- ` a list item). TeX treats line breaks as
/// spaces; `%` comments are dropped before joining.
pub fn collapse_display_math_lines(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_fence: Option<(char, usize)> = None;
    let mut math: Option<String> = None;

    for line in input.lines() {
        if let Some(buf) = math.as_mut() {
            let body = strip_tex_comment(line);
            if !buf.ends_with(' ') {
                buf.push(' ');
            }
            buf.push_str(body.trim());
            if count_unescaped_double_dollars(line) % 2 == 1 {
                out.push_str(buf.trim_end());
                out.push('\n');
                math = None;
            }
            continue;
        }
        let trimmed = line.trim_start();
        if let Some((fc, flen)) = in_fence {
            if is_closing_fence(trimmed, fc, flen) {
                in_fence = None;
            }
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some(fence) = detect_opening_fence(trimmed) {
            in_fence = Some(fence);
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if count_unescaped_double_dollars(line) % 2 == 1 {
            let mut buf = strip_tex_comment(line).trim_end().to_string();
            if buf.is_empty() {
                buf = line.trim_end().to_string();
            }
            math = Some(buf);
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    // Unclosed formula: keep what was gathered rather than dropping text.
    if let Some(buf) = math {
        out.push_str(&buf);
        out.push('\n');
    }
    out
}

fn count_unescaped_double_dollars(line: &str) -> usize {
    let bytes = line.as_bytes();
    let mut count = 0;
    let mut i = 0;
    while i + 1 < bytes.len() {
        if bytes[i] == b'\\' {
            i += 2;
            continue;
        }
        if bytes[i] == b'$' && bytes[i + 1] == b'$' {
            count += 1;
            i += 2;
            continue;
        }
        i += 1;
    }
    count
}

fn strip_tex_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => i += 2,
            b'%' => return &line[..i],
            _ => i += 1,
        }
    }
    line
}

/// Normalize `\(...\)` -> `$...$` and `\[...\]` -> `$$...$$` outside code blocks/spans,
/// ignoring `\$` and preventing unclosed `$` across blank lines.
pub fn normalize_math_delimiters(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 32);
    let lines: Vec<&str> = input.lines().collect();
    let mut in_fence: Option<(char, usize)> = None;

    for line in lines {
        let trimmed = line.trim_start();
        if let Some((fc, flen)) = in_fence {
            if is_closing_fence(trimmed, fc, flen) {
                in_fence = None;
            }
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some((fc, flen)) = detect_opening_fence(trimmed) {
            in_fence = Some((fc, flen));
            out.push_str(line);
            out.push('\n');
            continue;
        }

        // Process inline code spans and math delimiters on this line
        let normalized = normalize_line_math(line);
        out.push_str(&normalized);
        out.push('\n');
    }

    // Second pass: ensure unclosed single `$` does not leak across blank lines (paragraphs)
    guard_unclosed_dollars(&out)
}

fn normalize_line_math(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0usize;
    let mut in_code_ticks = 0usize;

    while i < chars.len() {
        let ch = chars[i];
        if ch == '`' {
            let start = i;
            while i < chars.len() && chars[i] == '`' {
                out.push('`');
                i += 1;
            }
            let run = i - start;
            if in_code_ticks == 0 {
                in_code_ticks = run;
            } else if in_code_ticks == run {
                in_code_ticks = 0;
            }
            continue;
        }

        if in_code_ticks > 0 {
            out.push(ch);
            i += 1;
            continue;
        }

        if ch == '\\' && i + 1 < chars.len() {
            let next = chars[i + 1];
            match next {
                '(' | ')' => {
                    out.push('$');
                    i += 2;
                    continue;
                }
                '[' | ']' => {
                    out.push_str("$$");
                    i += 2;
                    continue;
                }
                '$' => {
                    // Keep escaped `\$` as-is
                    out.push('\\');
                    out.push('$');
                    i += 2;
                    continue;
                }
                _ => {}
            }
        }

        out.push(ch);
        i += 1;
    }

    out
}

/// Prevent an unclosed single `$` in one paragraph from swallowing the rest of the document.
fn guard_unclosed_dollars(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_fence: Option<(char, usize)> = None;
    let mut paragraph = String::new();

    let flush_para = |para: &mut String, dst: &mut String| {
        if para.is_empty() {
            return;
        }
        // Count unescaped single `$` outside `$$` and inline code
        let mut single_positions = Vec::new();
        let bytes = para.as_bytes();
        let mut i = 0usize;
        let mut in_code = false;
        let mut in_display = false;
        while i < bytes.len() {
            if bytes[i] == b'`' {
                in_code = !in_code;
                i += 1;
                continue;
            }
            if !in_code && bytes[i] == b'\\' && i + 1 < bytes.len() && bytes[i + 1] == b'$' {
                i += 2;
                continue;
            }
            if !in_code && bytes[i] == b'$' {
                if i + 1 < bytes.len() && bytes[i + 1] == b'$' {
                    in_display = !in_display;
                    i += 2;
                    continue;
                } else if !in_display {
                    single_positions.push(i);
                }
            }
            i += 1;
        }
        if single_positions.len() % 2 == 1 {
            // Escape the last dangling `$`
            let last = *single_positions.last().unwrap();
            dst.push_str(&para[..last]);
            dst.push_str("\\$");
            dst.push_str(&para[last + 1..]);
        } else {
            dst.push_str(para);
        }
        para.clear();
    };

    for line in input.lines() {
        let trimmed = line.trim_start();
        if let Some((fc, flen)) = in_fence {
            if is_closing_fence(trimmed, fc, flen) {
                in_fence = None;
            }
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if let Some((fc, flen)) = detect_opening_fence(trimmed) {
            flush_para(&mut paragraph, &mut out);
            in_fence = Some((fc, flen));
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if line.trim().is_empty() {
            flush_para(&mut paragraph, &mut out);
            out.push('\n');
        } else {
            paragraph.push_str(line);
            paragraph.push('\n');
        }
    }
    flush_para(&mut paragraph, &mut out);
    out
}

/// Apply OI-wiki / CP-Algorithms compatibility macro normalizations before `mitex`.
pub fn apply_mitex_compat_preamble(latex: &str) -> String {
    let mut s = latex.trim().to_string();

    // Strip redundant leading `\displaystyle`
    while let Some(rest) = s.strip_prefix("\\displaystyle") {
        let next_is_alpha = rest.chars().next().is_some_and(|c| c.is_ascii_alphabetic());
        if next_is_alpha {
            break;
        }
        s = rest.trim_start().to_string();
    }

    // Strip MathJax strut macro definitions like `\newcommand\T{\Rule{0pt}{1em}{.3em}}`
    if s.contains("\\newcommand") && s.contains("\\Rule{") {
        s = strip_mathjax_rule_newcommand(&s);
    }

    // Normalize legacy LaTeX `eqnarray` / `eqnarray*` environments to `aligned` for mitex
    if s.contains("eqnarray") {
        s = s
            .replace("\\begin{eqnarray*}", "\\begin{aligned}")
            .replace("\\end{eqnarray*}", "\\end{aligned}")
            .replace("\\begin{eqnarray}", "\\begin{aligned}")
            .replace("\\end{eqnarray}", "\\end{aligned}");
    }

    // Replace high-frequency competitive programming LaTeX macros not always built into mitex
    const REPLACEMENTS: &[(&str, &str)] = &[
        ("\\lt", "<"),
        ("\\gt", ">"),
        ("\\gtreqqless", "\\gtreqless"),
        ("\\lcm", "\\operatorname{lcm}"),
        ("\\argmax", "\\operatorname*{arg\\,max}"),
        ("\\argmin", "\\operatorname*{arg\\,min}"),
        ("\\sgn", "\\operatorname{sgn}"),
        ("\\rank", "\\operatorname{rank}"),
        ("\\diag", "\\operatorname{diag}"),
    ];

    for &(macro_name, replacement) in REPLACEMENTS {
        s = replace_latex_command(&s, macro_name, replacement);
    }
    s
}

/// Strip MathJax-only `\newcommand\X{\Rule{...}{...}{...}}` lines from a math block.
fn strip_mathjax_rule_newcommand(input: &str) -> String {
    let mut kept = Vec::new();
    for line in input.lines() {
        let t = line.trim();
        if t.starts_with("\\newcommand") && t.contains("\\Rule{") {
            continue;
        }
        kept.push(line);
    }
    kept.join("\n").trim().to_string()
}

/// Replace a LaTeX command token `\cmd` only when not followed by another ASCII letter.
fn replace_latex_command(input: &str, cmd: &str, replacement: &str) -> String {
    if !input.contains(cmd) {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(cmd) {
        out.push_str(&rest[..idx]);
        let after = &rest[idx + cmd.len()..];
        let next_alpha = after
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic());
        if next_alpha {
            out.push_str(cmd);
        } else {
            out.push_str(replacement);
        }
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Convert a single LaTeX formula to Typst via `mitex`, with isolated error handling.
pub fn convert_wiki_math_isolated(latex: &str) -> std::result::Result<String, String> {
    let prepared = apply_mitex_compat_preamble(latex);
    if prepared.is_empty() {
        return Ok(String::new());
    }
    mitex::convert_math(&prepared, None)
}

// ============================================================================
// Stage 5: Event-Stream Rewrite, `uslugify` Anchors, Chunking & Offline Sandbox
// ============================================================================

/// Generate a `uslugify`-compatible anchor supporting Chinese & ASCII headings.
pub fn uslugify(heading: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in heading.trim().chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_dash = false;
        } else if (ch == '-' || ch == '_' || ch.is_whitespace()) && !out.is_empty() && !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        "section".to_string()
    } else {
        out
    }
}

/// Sanitize raw HTML block/inline against the safe offline allowlist.
/// Strips `<script>`, `<style>`, `<iframe>`, MathJax 2 tags, and unsafe HTML.
pub fn sanitize_wiki_html(html: &str) -> String {
    let trimmed = html.trim();
    // Preserve internal structural comments
    if trimmed.starts_with("<!-- xcpc-") || trimmed.starts_with("<!-- /xcpc-") {
        return html.to_string();
    }

    let lower = trimmed.to_ascii_lowercase();
    // Unconditionally drop script / style / iframe / mathjax 2
    if lower.contains("<script")
        || lower.contains("</script")
        || lower.contains("<style")
        || lower.contains("</style")
        || lower.contains("<iframe")
        || lower.contains("math/tex")
    {
        return String::new();
    }

    // Check allowlisted tags
    const ALLOWED_TAGS: &[&str] = &[
        "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "br", "hr", "details",
        "summary", "sup", "sub", "kbd", "mark",
    ];

    if let Some(tag_name) = extract_html_tag_name(&lower)
        && ALLOWED_TAGS.contains(&tag_name)
    {
        // Strip any `on*=` event handlers or `javascript:` URLs
        if lower.contains("javascript:")
            || lower.contains("onerror=")
            || lower.contains("onload=")
            || lower.contains("onclick=")
        {
            return String::new();
        }
        return html.to_string();
    }

    // Strip disallowed tag markup
    String::new()
}

fn extract_html_tag_name(lower_trimmed: &str) -> Option<&str> {
    let rest = lower_trimmed.strip_prefix('<')?;
    let rest = rest.strip_prefix('/').unwrap_or(rest).trim_start();
    let end = rest
        .find(|c: char| !c.is_ascii_alphanumeric())
        .unwrap_or(rest.len());
    if end == 0 { None } else { Some(&rest[..end]) }
}

/// Parse a Markdown document through all 5 deterministic stages.
pub fn parse_wiki_document(raw: &str, ctx: &WikiParseContext<'_>) -> ParsedWikiDocument {
    // Stage 1: Frontmatter strip
    let (frontmatter, body_after_fm) = strip_frontmatter(raw);

    // Stage 2: `--8<--` snippet expansion BEFORE code fence parsing
    let snippet_res = expand_snippets(
        body_after_fm,
        ctx.pack_root,
        ctx.docs_dir,
        ctx.rel_path,
        ctx.snippets_base_paths,
    );
    let mut warnings = snippet_res.warnings;

    // Stage 3: Admonitions & Tabbed recursive state machine
    let after_blocks = transform_admonitions_and_tabs(&snippet_res.text);

    // Stage 4: Math delimiter normalization
    let normalized_md = collapse_display_math_lines(&normalize_math_delimiters(&after_blocks));

    // Stage 5: Event-stream scan + rewrite + chunking + isolated mitex conversion
    let mut opts = Options::empty();
    opts.insert(
        Options::ENABLE_TABLES
            | Options::ENABLE_FOOTNOTES
            | Options::ENABLE_STRIKETHROUGH
            | Options::ENABLE_TASKLISTS
            | Options::ENABLE_MATH
            | Options::ENABLE_GFM,
    );

    let mut math_formulas: Vec<WikiMathFormula> = Vec::new();
    let mut math_diagnostics: Vec<WikiMathDiagnostic> = Vec::new();
    let mut code_blocks: Vec<WikiCodeBlock> = Vec::new();

    // Rewrite links, images, HTML, and capture headings / code / math via pulldown-cmark offset_iter
    let mut rewritten = String::with_capacity(normalized_md.len() + 64);
    let mut cursor = 0usize;

    let mut in_heading: Option<(HeadingLevel, usize, String)> = None;
    let mut in_code_block: Option<(String, Option<String>, String)> = None;
    let mut in_image: Option<(String, usize, String)> = None;
    let mut current_tab_label: Option<String> = None;
    let mut anchor_counts: HashMap<String, usize> = HashMap::new();

    // Track sections for slicing
    struct SectionBuilder {
        section_id: String,
        heading: String,
        level: u8,
        heading_path: String,
        anchor: String,
        is_intro: bool,
        start_offset: usize,
        plain_text: String,
        code_text: String,
        code_languages: Vec<String>,
    }

    let mut first_h1 = String::new();
    let mut current_h2 = String::new();
    let mut section_builders: Vec<SectionBuilder> = vec![SectionBuilder {
        section_id: "intro".to_string(),
        heading: String::new(),
        level: 1,
        heading_path: String::new(),
        anchor: "intro".to_string(),
        is_intro: true,
        start_offset: 0,
        plain_text: String::new(),
        code_text: String::new(),
        code_languages: Vec::new(),
    }];

    let parser = Parser::new_ext(&normalized_md, opts).into_offset_iter();

    for (event, range) in parser {
        match event {
            Event::Html(ref html) | Event::InlineHtml(ref html) => {
                let trimmed = html.trim();
                if let Some(rest) = trimmed.strip_prefix("<!-- xcpc-tab label=\"") {
                    if let Some(lbl) = rest.strip_suffix("\" -->") {
                        current_tab_label = Some(lbl.to_string());
                    }
                } else if trimmed == "<!-- /xcpc-tab -->" || trimmed == "<!-- /xcpc-tabs -->" {
                    current_tab_label = None;
                }

                let sanitized = sanitize_wiki_html(html);
                if sanitized != html.as_ref() && range.start >= cursor {
                    rewritten.push_str(&normalized_md[cursor..range.start]);
                    rewritten.push_str(&sanitized);
                    cursor = range.end;
                }
            }
            Event::InlineMath(ref tex) => {
                let idx = math_formulas.len();
                match convert_wiki_math_isolated(tex) {
                    Ok(typst) => math_formulas.push(WikiMathFormula {
                        index: idx,
                        latex: tex.to_string(),
                        display: false,
                        typst: Some(typst),
                        error: None,
                    }),
                    Err(err) => {
                        math_diagnostics.push(WikiMathDiagnostic {
                            latex: tex.to_string(),
                            display: false,
                            error: err.clone(),
                        });
                        math_formulas.push(WikiMathFormula {
                            index: idx,
                            latex: tex.to_string(),
                            display: false,
                            typst: None,
                            error: Some(err),
                        });
                    }
                }
            }
            Event::DisplayMath(ref tex) => {
                let idx = math_formulas.len();
                match convert_wiki_math_isolated(tex) {
                    Ok(typst) => math_formulas.push(WikiMathFormula {
                        index: idx,
                        latex: tex.to_string(),
                        display: true,
                        typst: Some(typst),
                        error: None,
                    }),
                    Err(err) => {
                        math_diagnostics.push(WikiMathDiagnostic {
                            latex: tex.to_string(),
                            display: true,
                            error: err.clone(),
                        });
                        math_formulas.push(WikiMathFormula {
                            index: idx,
                            latex: tex.to_string(),
                            display: true,
                            typst: None,
                            error: Some(err),
                        });
                    }
                }
            }
            Event::Start(Tag::Heading { level, .. }) => {
                in_heading = Some((level, range.start, String::new()));
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((level, heading_start, text)) = in_heading.take() {
                    let clean_title = text.trim().to_string();
                    let lvl_num = heading_level_num(level);
                    if lvl_num == 1 && first_h1.is_empty() {
                        first_h1 = clean_title.clone();
                        if let Some(intro) = section_builders.first_mut() {
                            intro.heading = clean_title.clone();
                            intro.heading_path = clean_title.clone();
                        }
                    } else if lvl_num == 2 || lvl_num == 3 {
                        let base_anchor = uslugify(&clean_title);
                        let cnt = anchor_counts.entry(base_anchor.clone()).or_insert(0);
                        let anchor = if *cnt == 0 {
                            base_anchor
                        } else {
                            format!("{base_anchor}-{}", *cnt)
                        };
                        *cnt += 1;

                        let heading_path = if lvl_num == 2 {
                            current_h2 = clean_title.clone();
                            if first_h1.is_empty() {
                                clean_title.clone()
                            } else {
                                format!("{first_h1} / {clean_title}")
                            }
                        } else {
                            match (first_h1.is_empty(), current_h2.is_empty()) {
                                (false, false) => {
                                    format!("{first_h1} / {current_h2} / {clean_title}")
                                }
                                (false, true) => format!("{first_h1} / {clean_title}"),
                                (true, false) => format!("{current_h2} / {clean_title}"),
                                (true, true) => clean_title.clone(),
                            }
                        };

                        // Record byte offset in `rewritten` corresponding to heading_start
                        if heading_start >= cursor {
                            rewritten.push_str(&normalized_md[cursor..heading_start]);
                            cursor = heading_start;
                        }
                        let rewritten_start = rewritten.len();

                        section_builders.push(SectionBuilder {
                            section_id: anchor.clone(),
                            heading: clean_title,
                            level: lvl_num,
                            heading_path,
                            anchor,
                            is_intro: false,
                            start_offset: rewritten_start,
                            plain_text: String::new(),
                            code_text: String::new(),
                            code_languages: Vec::new(),
                        });
                    }
                }
            }
            Event::Start(Tag::CodeBlock(kind)) => {
                let (lang, src_file) = parse_code_fence_info(&kind);
                in_code_block = Some((lang, src_file, String::new()));
            }
            Event::End(TagEnd::CodeBlock) => {
                if let Some((lang, src_file, code)) = in_code_block.take() {
                    let norm_lang = normalize_code_lang(&lang);
                    let cur_sec = section_builders.last_mut();
                    let section_id = cur_sec.as_ref().map(|s| s.section_id.clone());
                    if let Some(sec) = cur_sec {
                        if !norm_lang.is_empty() && !sec.code_languages.contains(&norm_lang) {
                            sec.code_languages.push(norm_lang.clone());
                        }
                        sec.code_text.push_str(&code);
                        sec.code_text.push('\n');
                    }
                    let id = format!("cb-{}", code_blocks.len() + 1);
                    code_blocks.push(WikiCodeBlock {
                        id,
                        language: norm_lang,
                        label: current_tab_label.clone(),
                        source_file: src_file,
                        section_id,
                        code,
                    });
                }
            }
            Event::Start(Tag::Image { dest_url, .. }) => {
                in_image = Some((dest_url.to_string(), range.start, String::new()));
            }
            Event::End(TagEnd::Image) => {
                if let Some((dest_url, img_start, alt)) = in_image.take()
                    && img_start >= cursor
                {
                    rewritten.push_str(&normalized_md[cursor..img_start]);
                    let replacement = rewrite_image_markdown(&dest_url, &alt, ctx, &mut warnings);
                    rewritten.push_str(&replacement);
                    cursor = range.end;
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                if let Some(new_url) = rewrite_internal_link(&dest_url, ctx)
                    && range.start >= cursor
                {
                    let slice = &normalized_md[range.start..range.end];
                    if let Some(replaced) = replace_link_dest_in_slice(slice, &dest_url, &new_url) {
                        rewritten.push_str(&normalized_md[cursor..range.start]);
                        rewritten.push_str(&replaced);
                        cursor = range.end;
                    }
                }
            }
            Event::Text(ref t) => {
                if let Some((_, _, ref mut h)) = in_heading {
                    h.push_str(t);
                } else if let Some((_, _, ref mut c)) = in_code_block {
                    c.push_str(t);
                } else if let Some((_, _, ref mut alt)) = in_image {
                    alt.push_str(t);
                } else if let Some(sec) = section_builders.last_mut() {
                    sec.plain_text.push_str(t);
                    sec.plain_text.push(' ');
                }
            }
            Event::Code(ref c) => {
                if let Some((_, _, ref mut h)) = in_heading {
                    h.push_str(c);
                } else if let Some((_, _, ref mut alt)) = in_image {
                    alt.push_str(c);
                } else if let Some(sec) = section_builders.last_mut() {
                    sec.plain_text.push_str(c);
                    sec.plain_text.push(' ');
                }
            }
            _ => {}
        }
    }

    if cursor < normalized_md.len() {
        rewritten.push_str(&normalized_md[cursor..]);
    }

    // Finalize title: frontmatter `title` -> first H1 -> MkDocs/literate nav title -> filename stem
    let title = frontmatter
        .title
        .clone()
        .or_else(|| (!first_h1.is_empty()).then(|| first_h1.clone()))
        .or_else(|| {
            ctx.nav_title
                .map(str::trim)
                .filter(|t| !t.is_empty())
                .map(str::to_string)
        })
        .unwrap_or_else(|| {
            ctx.rel_path
                .rsplit('/')
                .next()
                .unwrap_or(ctx.rel_path)
                .trim_end_matches(".md")
                .to_string()
        });

    if let Some(intro) = section_builders.first_mut()
        && intro.heading.is_empty()
    {
        intro.heading = title.clone();
        intro.heading_path = title.clone();
    }

    // Slice `rewritten` into section bodies
    let mut chunks = Vec::with_capacity(section_builders.len());
    let mut sections = Vec::with_capacity(section_builders.len());

    for idx in 0..section_builders.len() {
        let start = section_builders[idx].start_offset.min(rewritten.len());
        let end = if idx + 1 < section_builders.len() {
            section_builders[idx + 1]
                .start_offset
                .min(rewritten.len())
                .max(start)
        } else {
            rewritten.len()
        };
        let body_slice = rewritten[start..end].trim().to_string();
        let est_tokens = estimate_tokens(&body_slice);
        let sb = &section_builders[idx];
        sections.push(WikiSectionMeta {
            section_id: sb.section_id.clone(),
            heading: sb.heading.clone(),
            level: sb.level,
            heading_path: sb.heading_path.clone(),
            anchor: sb.anchor.clone(),
            est_tokens,
            code_languages: sb.code_languages.clone(),
        });
        chunks.push(ParsedWikiChunk {
            section_id: sb.section_id.clone(),
            heading: sb.heading.clone(),
            level: sb.level,
            heading_path: sb.heading_path.clone(),
            anchor: sb.anchor.clone(),
            is_intro: sb.is_intro,
            body_md: body_slice,
            plain_text: sb.plain_text.trim().to_string(),
            code_text: sb.code_text.trim().to_string(),
            code_languages: sb.code_languages.clone(),
            est_tokens,
        });
    }

    ParsedWikiDocument {
        title,
        first_h1,
        frontmatter,
        body_md: rewritten,
        chunks,
        sections,
        code_blocks,
        math_formulas,
        math_diagnostics,
        snippet_deps: snippet_res.snippet_deps,
        warnings,
    }
}

fn heading_level_num(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

/// Parse fenced code block info string, supporting plain `cpp` and CP-Algorithms `{.cpp file=foo.cpp}`.
fn parse_code_fence_info(kind: &CodeBlockKind<'_>) -> (String, Option<String>) {
    let info = match kind {
        CodeBlockKind::Fenced(s) => s.trim(),
        CodeBlockKind::Indented => return (String::new(), None),
    };
    if info.is_empty() {
        return (String::new(), None);
    }
    if info.starts_with('{') && info.ends_with('}') {
        let inner = &info[1..info.len() - 1];
        let mut lang = String::new();
        let mut file = None;
        for token in inner.split_whitespace() {
            if let Some(l) = token.strip_prefix('.') {
                if lang.is_empty() {
                    lang = l.to_string();
                }
            } else if let Some(f) = token.strip_prefix("file=") {
                file = Some(unquote_yaml(f));
            }
        }
        return (lang, file);
    }
    let lang = info.split_whitespace().next().unwrap_or("").to_string();
    (lang, None)
}

fn normalize_code_lang(lang: &str) -> String {
    match lang.trim().to_ascii_lowercase().as_str() {
        "c++" | "cc" | "cxx" | "cpp" => "cpp".to_string(),
        "py" | "python3" | "python" => "python".to_string(),
        "rs" | "rust" => "rust".to_string(),
        "js" | "javascript" => "javascript".to_string(),
        "ts" | "typescript" => "typescript".to_string(),
        other => other.to_string(),
    }
}

/// Rewrite relative `.md` links to `xcpc-wiki://<pack_id>/<canonical_doc>#<anchor>`.
fn rewrite_internal_link(dest_url: &str, ctx: &WikiParseContext<'_>) -> Option<String> {
    let trimmed = dest_url.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("mailto:")
        || trimmed.starts_with("xcpc-wiki://")
        || trimmed.starts_with("xcpc-asset://")
    {
        return None;
    }

    let (path_part, anchor) = match trimmed.split_once('#') {
        Some((p, a)) => (p, Some(a)),
        None => (trimmed, None),
    };

    if path_part.is_empty() {
        return None;
    }

    // Only rewrite `.md` or extensionless wiki doc links (skip `.pdf`, `.zip`, `.cpp`, etc.)
    let last_seg = path_part.rsplit('/').next().unwrap_or(path_part);
    let looks_like_md =
        path_part.ends_with(".md") || path_part.ends_with('/') || !last_seg.contains('.');
    if !looks_like_md {
        return None;
    }

    let mut resolved = resolve_relative_md(ctx.rel_path, path_part);
    if !resolved.ends_with(".md") {
        if resolved.is_empty() {
            resolved = "index.md".to_string();
        } else if path_part.ends_with('/') {
            resolved = format!("{resolved}/index.md");
        } else {
            resolved = format!("{resolved}.md");
        }
    }

    // Follow redirects transitively (bounded to 8 hops)
    let mut hops = 0usize;
    while let Some(next) = ctx.redirects.get(&resolved) {
        if next == &resolved || hops >= 8 {
            break;
        }
        resolved = next.clone();
        hops += 1;
    }

    let mut out = format!("xcpc-wiki://{}/{}", ctx.pack_id, resolved);
    if let Some(a) = anchor
        && !a.is_empty()
    {
        out.push('#');
        out.push_str(a);
    }
    Some(out)
}

fn replace_link_dest_in_slice(slice: &str, old_url: &str, new_url: &str) -> Option<String> {
    let target = format!("({old_url})");
    if let Some(pos) = slice.rfind(&target) {
        let mut out = String::with_capacity(slice.len() + new_url.len());
        out.push_str(&slice[..pos]);
        out.push('(');
        out.push_str(new_url);
        out.push(')');
        out.push_str(&slice[pos + target.len()..]);
        return Some(out);
    }
    None
}

/// Block remote `http://`/`https://` images and validate local images against path traversal.
/// Placeholder for an image that is not loaded offline: `![label](<xcpc-blocked:URL>)`. The render
/// stage turns it into a placeholder card; only `http(s)` URLs are kept so the reader can open them.
fn blocked_image_markdown(label: &str, url: Option<&str>) -> String {
    let safe_label = label.replace(['[', ']'], "").replace('\n', " ");
    let safe_url = url.unwrap_or("").replace(['<', '>', '\n'], "");
    format!("![{safe_label}](<{BLOCKED_IMAGE_SCHEME}{safe_url}>)")
}

fn rewrite_image_markdown(
    dest_url: &str,
    alt: &str,
    ctx: &WikiParseContext<'_>,
    warnings: &mut Vec<String>,
) -> String {
    let trimmed = dest_url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let label = if alt.trim().is_empty() {
        trimmed
    } else {
        alt.trim()
    };

    if lower.starts_with("http://") || lower.starts_with("https://") {
        return blocked_image_markdown(label, Some(trimmed));
    }
    if lower.starts_with("javascript:") || lower.starts_with("data:") || lower.starts_with("file:")
    {
        warnings.push(format!("blocked unsafe image URL: {trimmed}"));
        return blocked_image_markdown(label, None);
    }

    // Reject path traversal escaping docs_dir / pack_root
    let dir = ctx.rel_path.rsplit_once('/').map_or("", |(d, _)| d);
    let combined = if trimmed.starts_with('/') {
        trimmed.trim_start_matches('/').to_string()
    } else if dir.is_empty() {
        trimmed.to_string()
    } else {
        format!("{dir}/{trimmed}")
    };

    // Check raw `..` depth so we detect escape attempts even if file doesn't exist on disk yet
    let mut depth: isize = 0;
    for seg in combined.replace('\\', "/").split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                depth -= 1;
                if depth < 0 {
                    warnings.push(format!("blocked image path traversal: {trimmed}"));
                    return blocked_image_markdown(label, None);
                }
            }
            _ => depth += 1,
        }
    }

    let rel = normalize_rel_path(&combined);
    if rel.is_empty() {
        return blocked_image_markdown(label, None);
    }

    // If pack_root exists on disk and image exists, verify canonicalize stays inside pack_root
    if let Ok(canon_root) = fs::canonicalize(ctx.pack_root) {
        let candidate = if ctx.docs_dir == "." || ctx.docs_dir.is_empty() {
            canon_root.join(&rel)
        } else {
            canon_root.join(ctx.docs_dir).join(&rel)
        };
        if let Ok(canon_img) = fs::canonicalize(&candidate)
            && !canon_img.starts_with(&canon_root)
        {
            warnings.push(format!("blocked symlink image escape: {trimmed}"));
            return blocked_image_markdown(label, None);
        }
    }

    format!("![{alt}](xcpc-asset://{}/{rel})", ctx.pack_id)
}
