use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use crate::error::Result;
use crate::wiki_model::{
    KpackManifest, WikiLayoutFlavor, WikiNavNode, WikiRedirectSource, normalize_rel_path,
};

/// Result of inspecting a pack root directory's configuration and navigation structure.
#[derive(Debug, Clone, Default)]
pub struct ParsedPackConfig {
    pub site_name: Option<String>,
    pub docs_dir: String,
    pub layout_flavor: WikiLayoutFlavor,
    pub copyright: Option<String>,
    pub repo_url: Option<String>,
    pub snippets_base_paths: Vec<String>,
    pub nav: Vec<WikiNavNode>,
    pub redirects: Vec<(String, String, WikiRedirectSource)>,
}

/// Strip YAML quotes (single or double) and inline comments outside quotes.
fn clean_yaml_scalar(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    // Strip YAML tags except keep payload after `!relative`
    let val = if let Some(rest) = trimmed.strip_prefix("!relative") {
        let r = rest.trim();
        if r.is_empty() {
            return ".".to_string();
        }
        r
    } else if trimmed.starts_with("!!") || trimmed.starts_with("!ENV") || trimmed.starts_with('!') {
        // Ignore Python-specific tags like !!python/name:... or !ENV [...]
        return String::new();
    } else {
        trimmed
    };

    if val.len() >= 2 && val.starts_with('"') && val.ends_with('"') {
        return val[1..val.len() - 1]
            .replace("\\\"", "\"")
            .replace("\\\\", "\\");
    }
    if val.len() >= 2 && val.starts_with('\'') && val.ends_with('\'') {
        return val[1..val.len() - 1].replace("''", "'");
    }

    // Strip trailing unquoted `# comment`
    let mut out = String::new();
    let mut prev_space = false;
    for ch in val.chars() {
        if ch == '#' && prev_space {
            break;
        }
        prev_space = ch.is_whitespace();
        out.push(ch);
    }
    out.trim().to_string()
}

/// Count leading indentation spaces (tabs count as 2 spaces for YAML tolerance).
fn indent_width(line: &str) -> usize {
    let mut n = 0usize;
    for b in line.bytes() {
        match b {
            b' ' => n += 1,
            b'\t' => n += 2,
            _ => break,
        }
    }
    n
}

/// Split `key: value` on the first unquoted colon followed by whitespace or EOL.
fn split_yaml_kv(s: &str) -> Option<(&str, &str)> {
    let mut in_single = false;
    let mut in_double = false;
    let bytes = s.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'\'' if !in_double => in_single = !in_single,
            b'"' if !in_single => in_double = !in_double,
            b':' if !in_single && !in_double => {
                let next_ok = i + 1 == bytes.len()
                    || bytes[i + 1] == b' '
                    || bytes[i + 1] == b'\t'
                    || bytes[i + 1] == b'\r';
                if next_ok {
                    let key = s[..i].trim();
                    let val = s[i + 1..].trim();
                    return Some((key, val));
                }
            }
            _ => {}
        }
    }
    None
}

/// Tolerant line/event parser for `mkdocs.yml`.
///
/// Safely ignores `!!python/...`, `!ENV`, and unknown YAML tags; preserves `!relative`;
/// extracts `site_name`, `docs_dir`, `nav`, `copyright`, `repo_url`,
/// `pymdownx.snippets.base_path`, and `redirect_maps`.
pub fn parse_mkdocs_yml(yaml_text: &str) -> ParsedPackConfig {
    let mut cfg = ParsedPackConfig {
        docs_dir: "docs".to_string(),
        layout_flavor: WikiLayoutFlavor::Mkdocs,
        ..Default::default()
    };

    let lines: Vec<&str> = yaml_text.lines().collect();
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        let indent = indent_width(line);
        if indent == 0
            && let Some((raw_key, raw_val)) = split_yaml_kv(trimmed)
        {
            let key = clean_yaml_scalar(raw_key);
            match key.as_str() {
                "site_name" => {
                    let v = clean_yaml_scalar(raw_val);
                    if !v.is_empty() {
                        cfg.site_name = Some(v);
                    }
                }
                "docs_dir" => {
                    let v = clean_yaml_scalar(raw_val);
                    if !v.is_empty() {
                        cfg.docs_dir = normalize_rel_path(&v);
                    }
                }
                "copyright" => {
                    let v = clean_yaml_scalar(raw_val);
                    if !v.is_empty() {
                        cfg.copyright = Some(v);
                    }
                }
                "repo_url" => {
                    let v = clean_yaml_scalar(raw_val);
                    if !v.is_empty() {
                        cfg.repo_url = Some(v);
                    }
                }
                "nav" => {
                    i += 1;
                    let (nodes, next_i) = parse_yaml_nav_block(&lines, i, 0);
                    cfg.nav = nodes;
                    i = next_i;
                    continue;
                }
                "markdown_extensions" => {
                    i += 1;
                    let (paths, next_i) = parse_snippets_base_paths(&lines, i);
                    cfg.snippets_base_paths.extend(paths);
                    i = next_i;
                    continue;
                }
                "plugins" => {
                    i += 1;
                    let (redirects, next_i) = parse_plugins_redirects(&lines, i);
                    for (old_p, new_p) in redirects {
                        cfg.redirects
                            .push((old_p, new_p, WikiRedirectSource::OiwikiFile));
                    }
                    i = next_i;
                    continue;
                }
                _ => {}
            }
        }
        i += 1;
    }

    if cfg.docs_dir.is_empty() {
        cfg.docs_dir = "docs".to_string();
    }
    cfg
}

fn parse_yaml_nav_block(
    lines: &[&str],
    mut i: usize,
    parent_indent: usize,
) -> (Vec<WikiNavNode>, usize) {
    let mut nodes: Vec<WikiNavNode> = Vec::new();
    let mut block_indent: Option<usize> = None;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        let ind = indent_width(line);
        if ind <= parent_indent && !trimmed.starts_with('-') {
            break;
        }
        if let Some(bi) = block_indent {
            if ind < bi {
                break;
            }
        } else if trimmed.starts_with('-') {
            if ind < parent_indent {
                break;
            }
            block_indent = Some(ind);
        } else {
            break;
        }

        let current_indent = block_indent.unwrap_or(ind);
        if ind > current_indent {
            // Unexpected deeper line without parent; skip safely.
            i += 1;
            continue;
        }

        let after_dash = match trimmed.strip_prefix('-') {
            Some(rest) => rest.trim(),
            None => break,
        };

        if after_dash.is_empty() {
            i += 1;
            continue;
        }

        if let Some((raw_k, raw_v)) = split_yaml_kv(after_dash) {
            let title = clean_yaml_scalar(raw_k);
            let val = clean_yaml_scalar(raw_v);
            if !val.is_empty() {
                let rel = normalize_rel_path(&val);
                nodes.push(WikiNavNode {
                    title: if title.is_empty() { rel.clone() } else { title },
                    rel_path: Some(rel),
                    doc_uid: None,
                    children: Vec::new(),
                });
                i += 1;
            } else {
                // Nested section
                i += 1;
                let (children, next_i) = parse_yaml_nav_block(lines, i, current_indent);
                i = next_i;
                if !title.is_empty() || !children.is_empty() {
                    nodes.push(WikiNavNode {
                        title,
                        rel_path: None,
                        doc_uid: None,
                        children,
                    });
                }
            }
        } else {
            // Bare item `- index.md`
            let val = clean_yaml_scalar(after_dash);
            if !val.is_empty() {
                let rel = normalize_rel_path(&val);
                let title = rel
                    .rsplit('/')
                    .next()
                    .unwrap_or(&rel)
                    .trim_end_matches(".md")
                    .to_string();
                nodes.push(WikiNavNode {
                    title,
                    rel_path: Some(rel),
                    doc_uid: None,
                    children: Vec::new(),
                });
            }
            i += 1;
        }
    }

    (nodes, i)
}

fn parse_snippets_base_paths(lines: &[&str], mut i: usize) -> (Vec<String>, usize) {
    let mut paths = Vec::new();
    let mut in_snippets = false;
    let mut snippets_indent = 0usize;
    let mut in_base_path_list = false;
    let mut base_path_indent = 0usize;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        let ind = indent_width(line);
        if ind == 0 {
            break;
        }

        if in_base_path_list {
            if ind > base_path_indent {
                if let Some(item) = trimmed.strip_prefix('-') {
                    let v = clean_yaml_scalar(item);
                    if !v.is_empty() {
                        let norm = if v == "." {
                            ".".to_string()
                        } else {
                            normalize_rel_path(&v)
                        };
                        if !norm.is_empty() {
                            paths.push(norm);
                        }
                    }
                }
                i += 1;
                continue;
            } else {
                in_base_path_list = false;
            }
        }

        if in_snippets && ind <= snippets_indent {
            in_snippets = false;
        }

        let candidate = trimmed.strip_prefix('-').map_or(trimmed, str::trim);
        if candidate.starts_with("pymdownx.snippets") {
            in_snippets = true;
            snippets_indent = ind;
        } else if in_snippets
            && let Some((k, v)) = split_yaml_kv(candidate)
            && clean_yaml_scalar(k) == "base_path"
        {
            let trimmed_v = v.trim();
            if trimmed_v.is_empty() {
                in_base_path_list = true;
                base_path_indent = ind;
            } else if trimmed_v.starts_with('[') && trimmed_v.ends_with(']') {
                for elem in trimmed_v[1..trimmed_v.len() - 1].split(',') {
                    let c = clean_yaml_scalar(elem);
                    if !c.is_empty() {
                        let norm = if c == "." {
                            ".".to_string()
                        } else {
                            normalize_rel_path(&c)
                        };
                        if !norm.is_empty() {
                            paths.push(norm);
                        }
                    }
                }
            } else {
                let c = clean_yaml_scalar(trimmed_v);
                if !c.is_empty() {
                    let norm = if c == "." {
                        ".".to_string()
                    } else {
                        normalize_rel_path(&c)
                    };
                    if !norm.is_empty() {
                        paths.push(norm);
                    }
                }
            }
        }
        i += 1;
    }

    (paths, i)
}

fn parse_plugins_redirects(lines: &[&str], mut i: usize) -> (Vec<(String, String)>, usize) {
    let mut redirects = Vec::new();
    let mut in_redirect_maps = false;
    let mut maps_indent = 0usize;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        let ind = indent_width(line);
        if ind == 0 {
            break;
        }

        if in_redirect_maps {
            if ind > maps_indent {
                if let Some((k, v)) = split_yaml_kv(trimmed) {
                    let old_p = normalize_rel_path(&clean_yaml_scalar(k));
                    let new_p = normalize_rel_path(&clean_yaml_scalar(v));
                    if !old_p.is_empty() && !new_p.is_empty() {
                        redirects.push((old_p, new_p));
                    }
                }
                i += 1;
                continue;
            } else {
                in_redirect_maps = false;
            }
        }

        let candidate = trimmed.strip_prefix('-').map_or(trimmed, str::trim);
        if let Some((k, _)) = split_yaml_kv(candidate)
            && clean_yaml_scalar(k) == "redirect_maps"
        {
            in_redirect_maps = true;
            maps_indent = ind;
        }
        i += 1;
    }

    (redirects, i)
}

/// Parse `zensical.toml` (TOML equivalent of `mkdocs.yml`).
pub fn parse_zensical_toml(toml_text: &str) -> Result<ParsedPackConfig> {
    let val: toml::Value = toml::from_str(toml_text)?;
    let mut cfg = ParsedPackConfig {
        docs_dir: "docs".to_string(),
        layout_flavor: WikiLayoutFlavor::Mkdocs,
        ..Default::default()
    };

    let project = val.get("project").unwrap_or(&val);
    if let Some(s) = project.get("site_name").and_then(toml::Value::as_str) {
        cfg.site_name = Some(s.to_string());
    }
    if let Some(s) = project.get("docs_dir").and_then(toml::Value::as_str) {
        let norm = normalize_rel_path(s);
        if !norm.is_empty() {
            cfg.docs_dir = norm;
        }
    }
    if let Some(s) = project.get("copyright").and_then(toml::Value::as_str) {
        cfg.copyright = Some(s.to_string());
    }
    if let Some(s) = project.get("repo_url").and_then(toml::Value::as_str) {
        cfg.repo_url = Some(s.to_string());
    }
    if let Some(nav_arr) = project.get("nav").and_then(toml::Value::as_array) {
        cfg.nav = parse_toml_nav_array(nav_arr);
    }

    Ok(cfg)
}

fn parse_toml_nav_array(arr: &[toml::Value]) -> Vec<WikiNavNode> {
    let mut out = Vec::new();
    for item in arr {
        match item {
            toml::Value::String(s) => {
                let rel = normalize_rel_path(s);
                let title = rel
                    .rsplit('/')
                    .next()
                    .unwrap_or(&rel)
                    .trim_end_matches(".md")
                    .to_string();
                out.push(WikiNavNode {
                    title,
                    rel_path: Some(rel),
                    doc_uid: None,
                    children: Vec::new(),
                });
            }
            toml::Value::Table(tbl) => {
                for (k, v) in tbl {
                    match v {
                        toml::Value::String(path) => {
                            out.push(WikiNavNode {
                                title: k.clone(),
                                rel_path: Some(normalize_rel_path(path)),
                                doc_uid: None,
                                children: Vec::new(),
                            });
                        }
                        toml::Value::Array(sub) => {
                            out.push(WikiNavNode {
                                title: k.clone(),
                                rel_path: None,
                                doc_uid: None,
                                children: parse_toml_nav_array(sub),
                            });
                        }
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// Parse Markdown unordered-list navigation (`navigation.md` / `SUMMARY.md`, CP-Algorithms compatible).
pub fn parse_literate_nav(markdown: &str) -> Vec<WikiNavNode> {
    let mut root: Vec<WikiNavNode> = Vec::new();
    // Stack of (indent_level, index_path_in_tree)
    let mut stack: Vec<(usize, WikiNavNode)> = Vec::new();

    for line in markdown.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let ind = indent_width(line);
        let rest = if let Some(r) = trimmed.strip_prefix("- ") {
            r.trim()
        } else if let Some(r) = trimmed.strip_prefix("* ") {
            r.trim()
        } else {
            continue;
        };

        let node = if let Some((title, target)) = parse_md_link(rest) {
            let clean_target = target.split('#').next().unwrap_or(target).trim();
            WikiNavNode {
                title: title.to_string(),
                rel_path: if clean_target.is_empty() {
                    None
                } else {
                    Some(normalize_rel_path(clean_target))
                },
                doc_uid: None,
                children: Vec::new(),
            }
        } else {
            WikiNavNode {
                title: rest.to_string(),
                rel_path: None,
                doc_uid: None,
                children: Vec::new(),
            }
        };

        while let Some((top_ind, _)) = stack.last() {
            if *top_ind >= ind {
                let (_, finished) = stack.pop().unwrap();
                attach_node(&mut stack, &mut root, finished);
            } else {
                break;
            }
        }
        stack.push((ind, node));
    }

    while let Some((_, finished)) = stack.pop() {
        attach_node(&mut stack, &mut root, finished);
    }

    root
}

fn attach_node(stack: &mut [(usize, WikiNavNode)], root: &mut Vec<WikiNavNode>, node: WikiNavNode) {
    if let Some((_, parent)) = stack.last_mut() {
        parent.children.push(node);
    } else {
        root.push(node);
    }
}

fn parse_md_link(s: &str) -> Option<(&str, &str)> {
    let start_b = s.find('[')?;
    let end_b = s[start_b + 1..].find(']')? + start_b + 1;
    let rest = &s[end_b + 1..];
    if !rest.starts_with('(') {
        return None;
    }
    let end_p = rest[1..].find(')')? + 1;
    let title = s[start_b + 1..end_b].trim();
    let target = rest[1..end_p].trim();
    Some((title, target))
}

/// Build a `flat_dir` navigation tree by scanning all `.md` files under `docs_root`.
pub fn build_flat_dir_nav(docs_root: &Path) -> Result<Vec<WikiNavNode>> {
    let mut files = Vec::new();
    collect_md_files(docs_root, docs_root, &mut files)?;
    files.sort();

    #[derive(Default)]
    struct DirNode {
        files: Vec<(String, String)>,
        subdirs: BTreeMap<String, DirNode>,
    }

    fn insert(node: &mut DirNode, parts: &[&str], full_rel: &str) {
        if parts.len() == 1 {
            let title = parts[0].trim_end_matches(".md").to_string();
            node.files.push((title, full_rel.to_string()));
        } else if !parts.is_empty() {
            let sub = node.subdirs.entry(parts[0].to_string()).or_default();
            insert(sub, &parts[1..], full_rel);
        }
    }

    fn to_nav(dir: DirNode) -> Vec<WikiNavNode> {
        let mut out = Vec::new();
        for (title, rel) in dir.files {
            out.push(WikiNavNode {
                title,
                rel_path: Some(rel),
                doc_uid: None,
                children: Vec::new(),
            });
        }
        for (name, sub) in dir.subdirs {
            let children = to_nav(sub);
            if !children.is_empty() {
                out.push(WikiNavNode {
                    title: name,
                    rel_path: None,
                    doc_uid: None,
                    children,
                });
            }
        }
        out
    }

    let mut root = DirNode::default();
    for rel in &files {
        let parts: Vec<&str> = rel.split('/').collect();
        insert(&mut root, &parts, rel);
    }
    Ok(to_nav(root))
}

fn collect_md_files(base: &Path, dir: &Path, out: &mut Vec<String>) -> Result<()> {
    if !dir.is_dir() {
        return Ok(());
    }
    let mut entries: Vec<_> = fs::read_dir(dir)?
        .filter_map(std::result::Result::ok)
        .collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.')
            || name_str == "node_modules"
            || name_str == "target"
            || name_str == "__pycache__"
        {
            continue;
        }
        let path = entry.path();
        let ft = entry.file_type()?;
        if ft.is_symlink() {
            continue;
        }
        if ft.is_dir() {
            collect_md_files(base, &path, out)?;
        } else if ft.is_file()
            && path
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("md"))
            && let Ok(rel) = path.strip_prefix(base)
        {
            let norm = normalize_rel_path(&rel.to_string_lossy());
            if !norm.is_empty() {
                out.push(norm);
            }
        }
    }
    Ok(())
}

/// Parse an external redirects file (e.g. OI-wiki `redirects` YAML/key-value mapping).
pub fn parse_redirects_file(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((old_s, new_s)) = split_yaml_kv(trimmed) {
            let old_p = normalize_rel_path(&clean_yaml_scalar(old_s));
            let new_p = normalize_rel_path(&clean_yaml_scalar(new_s));
            if !old_p.is_empty() && !new_p.is_empty() && old_p != new_p {
                out.push((old_p, new_p));
            }
        } else if let Some((old_s, new_s)) = trimmed.split_once("->") {
            let old_p = normalize_rel_path(old_s.trim());
            let new_p = normalize_rel_path(new_s.trim());
            if !old_p.is_empty() && !new_p.is_empty() && old_p != new_p {
                out.push((old_p, new_p));
            }
        }
    }
    out
}

/// Detect a CP-Algorithms redirect stub in a Markdown file body.
/// Returns the normalized target relative path if the document is purely a redirect stub.
pub fn detect_cp_redirect_stub(rel_path: &str, content: &str) -> Option<String> {
    let trimmed = content.trim();
    if trimmed.len() > 1024 {
        return None;
    }
    // Pattern 1: `<meta http-equiv="refresh" content="0; url=...">`
    let lower = trimmed.to_ascii_lowercase();
    if (lower.contains("http-equiv=\"refresh\"") || lower.contains("http-equiv='refresh'"))
        && let Some(pos) = lower.find("url=")
    {
        let after = &trimmed[pos + 4..];
        let end = after
            .find(|c: char| c == '"' || c == '\'' || c == '>' || c.is_whitespace())
            .unwrap_or(after.len());
        let target = after[..end].trim();
        if !target.is_empty() && !target.starts_with("http://") && !target.starts_with("https://") {
            return Some(resolve_relative_md(rel_path, target));
        }
    }
    // Pattern 2: short stub containing `redirect` / `moved to` and a single markdown link
    if trimmed.lines().count() <= 6
        && (lower.contains("redirect")
            || lower.contains("moved to")
            || lower.contains("has been moved"))
        && let Some((_, target)) = parse_md_link(trimmed)
        && !target.starts_with("http://")
        && !target.starts_with("https://")
    {
        return Some(resolve_relative_md(rel_path, target));
    }
    None
}

/// Resolve a relative link path against a document's relative path inside `docs_dir`.
pub fn resolve_relative_md(from_rel_path: &str, target: &str) -> String {
    let clean = target.split('#').next().unwrap_or(target).trim();
    if let Some(stripped) = clean.strip_prefix('/') {
        return normalize_rel_path(stripped);
    }
    let dir = from_rel_path.rsplit_once('/').map_or("", |(d, _)| d);
    let combined = if dir.is_empty() {
        clean.to_string()
    } else {
        format!("{dir}/{clean}")
    };
    normalize_rel_path(&combined)
}

/// Auto-detect layout flavor, config, nav tree, and redirects from a pack root directory.
pub fn detect_pack_config(
    pack_root: &Path,
    manifest: Option<&KpackManifest>,
) -> Result<ParsedPackConfig> {
    let mut cfg = ParsedPackConfig {
        docs_dir: manifest
            .map(|m| normalize_rel_path(&m.docs_dir))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "docs".to_string()),
        layout_flavor: manifest
            .map(|m| m.layout_flavor)
            .unwrap_or(WikiLayoutFlavor::FlatDir),
        ..Default::default()
    };

    // 1. Check `mkdocs.yml` / `mkdocs.yaml` / `zensical.toml`
    let mkdocs_path = if pack_root.join("mkdocs.yml").is_file() {
        Some(pack_root.join("mkdocs.yml"))
    } else if pack_root.join("mkdocs.yaml").is_file() {
        Some(pack_root.join("mkdocs.yaml"))
    } else {
        None
    };

    if let Some(mp) = mkdocs_path {
        if let Ok(text) = fs::read_to_string(&mp) {
            cfg = parse_mkdocs_yml(&text);
        }
    } else if pack_root.join("zensical.toml").is_file()
        && let Ok(text) = fs::read_to_string(pack_root.join("zensical.toml"))
        && let Ok(parsed) = parse_zensical_toml(&text)
    {
        cfg = parsed;
    }

    // Apply manifest overrides if present
    if let Some(m) = manifest {
        cfg.site_name = Some(m.name.clone());
        let md = normalize_rel_path(&m.docs_dir);
        if !md.is_empty() {
            cfg.docs_dir = md;
        }
        if !m.snippets_base_paths.is_empty() {
            cfg.snippets_base_paths = m
                .snippets_base_paths
                .iter()
                .map(|p| normalize_rel_path(p))
                .collect();
        }
        if m.upstream_repo.is_some() {
            cfg.repo_url = m.upstream_repo.clone();
        }
        if let Some(ref rf) = m.redirects_file {
            let rf_path = pack_root.join(normalize_rel_path(rf));
            if rf_path.is_file()
                && let Ok(text) = fs::read_to_string(&rf_path)
            {
                for (old_p, new_p) in parse_redirects_file(&text) {
                    cfg.redirects
                        .push((old_p, new_p, WikiRedirectSource::OiwikiFile));
                }
            }
        }
    }

    // Check if `docs_dir` exists; if not, check `src` (CP-Algorithms) or `.`
    if !pack_root.join(&cfg.docs_dir).is_dir() {
        if pack_root.join("src").is_dir() {
            cfg.docs_dir = "src".to_string();
        } else {
            cfg.docs_dir = ".".to_string();
        }
    }

    let docs_root = if cfg.docs_dir == "." {
        pack_root.to_path_buf()
    } else {
        pack_root.join(&cfg.docs_dir)
    };

    // 2. If `nav` is empty, try `literate-nav` (`navigation.md` / `SUMMARY.md`)
    if cfg.nav.is_empty() {
        for nav_file in ["navigation.md", "SUMMARY.md"] {
            let cand = docs_root.join(nav_file);
            if cand.is_file()
                && let Ok(text) = fs::read_to_string(&cand)
            {
                let parsed = parse_literate_nav(&text);
                if !parsed.is_empty() {
                    cfg.nav = parsed;
                    cfg.layout_flavor = WikiLayoutFlavor::LiterateNav;
                    break;
                }
            }
        }
    }

    // 3. Fallback to `flat_dir`
    if cfg.nav.is_empty() {
        cfg.nav = build_flat_dir_nav(&docs_root)?;
        cfg.layout_flavor = WikiLayoutFlavor::FlatDir;
    }

    Ok(cfg)
}
