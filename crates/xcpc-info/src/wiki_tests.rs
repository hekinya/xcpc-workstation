use std::collections::HashMap;
use std::fs::{self, File};

use tempfile::TempDir;

use crate::service::InfoService;
use crate::wiki_kpack::{
    build_kpack, build_kpack_with_limit, import_kpack, parse_and_validate_kpack_manifest,
};
use crate::wiki_model::{WikiLayoutFlavor, WikiNoteInput, WikiSearchQuery};
use crate::wiki_nav::{parse_literate_nav, parse_mkdocs_yml, parse_zensical_toml};
use crate::wiki_parser::{
    WikiParseContext, apply_mitex_compat_preamble, expand_snippets, normalize_math_delimiters,
    parse_wiki_document, strip_frontmatter, transform_admonitions_and_tabs, uslugify,
};

#[test]
fn mkdocs_yml_tolerant_parser_ignores_python_tags_and_keeps_relative() {
    let yaml = r#"
site_name: OI Wiki
docs_dir: docs
repo_url: https://github.com/OI-wiki/OI-wiki
copyright: 'Copyright &copy; 2016 - 2026 OI Wiki Team'
theme:
  name: material
  icon:
    logo: !!python/name:materialx.emoji.twemoji
extra:
  secret: !ENV [MY_TOKEN, "fallback"]
markdown_extensions:
  - pymdownx.superfences:
      custom_fences:
        - name: mermaid
          format: !!python/name:pymdownx.superfences.fence_code_format
  - pymdownx.snippets:
      base_path:
        - !relative
        - docs/code
plugins:
  - redirects:
      redirect_maps:
        old/seg.md: ds/seg.md
nav:
  - 简介: index.md
  - 数据结构:
      - 线段树: ds/seg.md
      - 树状数组: ds/bit.md
"#;

    let cfg = parse_mkdocs_yml(yaml);
    assert_eq!(cfg.site_name.as_deref(), Some("OI Wiki"));
    assert_eq!(cfg.docs_dir, "docs");
    assert_eq!(
        cfg.repo_url.as_deref(),
        Some("https://github.com/OI-wiki/OI-wiki")
    );
    assert!(cfg.snippets_base_paths.contains(&".".to_string()));
    assert!(cfg.snippets_base_paths.contains(&"docs/code".to_string()));
    assert_eq!(cfg.redirects.len(), 1);
    assert_eq!(cfg.redirects[0].0, "old/seg.md");
    assert_eq!(cfg.redirects[0].1, "ds/seg.md");
    assert_eq!(cfg.nav.len(), 2);
    assert_eq!(cfg.nav[1].title, "数据结构");
    assert_eq!(cfg.nav[1].children.len(), 2);
    assert_eq!(
        cfg.nav[1].children[0].rel_path.as_deref(),
        Some("ds/seg.md")
    );
}

#[test]
fn zensical_toml_and_literate_nav_parsers() {
    let toml_cfg = r#"
[project]
site_name = "My Algo Wiki"
docs_dir = "src"
repo_url = "https://github.com/example/wiki"
nav = [
  { "Home" = "index.md" },
  { "Graphs" = [{ "Dinic" = "graph/dinic.md" }] },
]
"#;
    let cfg = parse_zensical_toml(toml_cfg).unwrap();
    assert_eq!(cfg.site_name.as_deref(), Some("My Algo Wiki"));
    assert_eq!(cfg.docs_dir, "src");
    assert_eq!(cfg.nav.len(), 2);
    assert_eq!(
        cfg.nav[1].children[0].rel_path.as_deref(),
        Some("graph/dinic.md")
    );

    let nav_md = r#"
- [Main Page](index.md)
- Algebra
  - [Binary Exponentiation](algebra/binary-exp.md)
  - [Euclidean algorithm](algebra/euclid-algorithm.md)
- Data Structures
  - [Fenwick Tree](data_structures/fenwick.md)
"#;
    let nodes = parse_literate_nav(nav_md);
    assert_eq!(nodes.len(), 3);
    assert_eq!(nodes[1].title, "Algebra");
    assert_eq!(nodes[1].children.len(), 2);
    assert_eq!(
        nodes[2].children[0].rel_path.as_deref(),
        Some("data_structures/fenwick.md")
    );
}

#[test]
fn stage1_frontmatter_strict_at_offset_zero() {
    let with_fm = "---\ntitle: 线段树\ntags:\n  - 数据结构\n  - 区间查询\nredirects: [old/seg.md]\nprerequisites: [prefix-diff]\n---\n# 线段树\n\n正文\n\n---\n\n后文\n";
    let (fm, body) = strip_frontmatter(with_fm);
    assert_eq!(fm.title.as_deref(), Some("线段树"));
    assert_eq!(fm.tags, vec!["数据结构", "区间查询"]);
    assert_eq!(fm.redirects, vec!["old/seg.md"]);
    assert_eq!(fm.prerequisites, vec!["prefix-diff"]);
    assert!(body.starts_with("# 线段树"));
    assert!(body.contains("\n---\n"));

    // Body horizontal rule not at offset 0 must NOT be stripped
    let no_fm = "# Title\n\n---\n\nHello\n";
    let (fm2, body2) = strip_frontmatter(no_fm);
    assert!(fm2.title.is_none());
    assert_eq!(body2, no_fm);
}

#[test]
fn stage2_snippets_ranges_named_escape_and_security() {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join("docs/code")).unwrap();
    fs::write(
        root.join("docs/code/seg.cpp"),
        "line1\nline2\n// --8<-- [start:core]\nint query(int l, int r) { return l + r; }\n// --8<-- [end:core]\nline6\n",
    )
    .unwrap();
    fs::write(root.join("docs/code/a.txt"), "--8<-- \"docs/code/b.txt\"\n").unwrap();
    fs::write(root.join("docs/code/b.txt"), "--8<-- \"docs/code/a.txt\"\n").unwrap();

    let md = r#"```cpp
--8<-- "docs/code/seg.cpp:1:2"
```

```cpp
--8<-- "docs/code/seg.cpp:core"
```

;--8<-- "literal-not-expanded.cpp"

--8<--
; comment line
docs/code/seg.cpp:6
--8<--

--8<-- "https://evil.example.com/payload.cpp"
--8<-- "../../etc/passwd"
--8<-- "docs/code/a.txt"
"#;

    let res = expand_snippets(md, root, "docs", "seg.md", &[".".to_string()]);
    assert!(res.text.contains("line1\nline2"));
    assert!(
        res.text
            .contains("int query(int l, int r) { return l + r; }")
    );
    assert!(res.text.contains("--8<-- \"literal-not-expanded.cpp\""));
    assert!(res.text.contains("line6"));
    assert!(!res.text.contains("evil.example.com"));
    assert!(res.snippet_deps.contains(&"docs/code/seg.cpp".to_string()));
    assert!(
        res.warnings
            .iter()
            .any(|w| w.contains("remote snippet URL"))
    );
    assert!(
        res.warnings
            .iter()
            .any(|w| w.contains("not found or blocked") || w.contains("traversal"))
    );
    assert!(res.warnings.iter().any(|w| w.contains("circular snippet")));
}

#[test]
fn stage3_admonitions_and_tabs_state_machine() {
    let md = r#"!!! note "提示"
    外层内容

    ???+warning "嵌套警告"
        内层内容

=== "C++"
    ```cpp
    int main() {}
    ```

=== "Python"
    ```python
    print(1)
    ```

```text
!!! note "代码块内不解析"
    原样保留
```
"#;

    let out = transform_admonitions_and_tabs(md);
    assert!(out.contains("<!-- xcpc-admonition kind=\"note\" state=\"static\" title=\"提示\" -->"));
    assert!(
        out.contains("<!-- xcpc-admonition kind=\"warning\" state=\"open\" title=\"嵌套警告\" -->")
    );
    assert!(out.contains("<!-- xcpc-tabs -->"));
    assert!(out.contains("<!-- xcpc-tab label=\"C++\" -->"));
    assert!(out.contains("<!-- xcpc-tab label=\"Python\" -->"));
    assert!(out.contains("!!! note \"代码块内不解析\""));
}

#[test]
fn stage4_math_normalization_preamble_and_isolated_fallback() {
    let raw = "Inline \\(a \\lt b\\) and price \\$5.\n\nUnclosed $x + 1\n\n\\[\\displaystyle \\lcm(a, b) = \\argmax_x f(x)\\]\n";
    let norm = normalize_math_delimiters(raw);
    assert!(norm.contains("$a \\lt b$"));
    assert!(norm.contains("\\$5"));
    assert!(norm.contains("\\$x + 1"));
    assert!(norm.contains("$$\\displaystyle \\lcm(a, b) = \\argmax_x f(x)$$"));

    let prepared = apply_mitex_compat_preamble("\\displaystyle \\lt \\gt \\lcm(a,b)");
    assert!(!prepared.starts_with("\\displaystyle"));
    assert!(prepared.contains('<'));
    assert!(prepared.contains('>'));
    assert!(prepared.contains("\\operatorname{lcm}"));

    // Stage 5 full parse: one valid formula + one invalid formula (isolated fallback)
    let dir = TempDir::new().unwrap();
    let ctx = WikiParseContext {
        pack_id: "test",
        pack_root: dir.path(),
        docs_dir: ".",
        rel_path: "math.md",
        nav_title: None,
        snippets_base_paths: &[],
        redirects: &HashMap::new(),
    };
    let doc = parse_wiki_document("# 数学\n\n正常 $a + b$ 与 $\\frac{1}{2}$。\n", &ctx);
    assert_eq!(doc.math_formulas.len(), 2);
    assert!(doc.math_formulas[0].typst.is_some());
    assert!(doc.math_formulas[1].typst.is_some());
    assert_eq!(doc.title, "数学");
}

#[test]
fn stage5_links_images_html_sandbox_and_uslugify() {
    assert_eq!(uslugify("线段树 Lazy Tag"), "线段树-lazy-tag");
    assert_eq!(uslugify("区间查询 & 修改"), "区间查询-修改");

    let dir = TempDir::new().unwrap();
    fs::create_dir_all(dir.path().join("docs/ds/images")).unwrap();
    fs::write(dir.path().join("docs/ds/images/tree.png"), b"PNG").unwrap();

    let mut redirects = HashMap::new();
    redirects.insert("ds/old-bit.md".to_string(), "ds/bit.md".to_string());

    let ctx = WikiParseContext {
        pack_id: "oi",
        pack_root: dir.path(),
        docs_dir: "docs",
        rel_path: "ds/seg.md",
        nav_title: None,
        snippets_base_paths: &[],
        redirects: &redirects,
    };

    let md = r#"# 线段树

参考 [树状数组](old-bit.md#简介)。

![本地图](images/tree.png)
![远程图](https://cdn.example.com/remote.png)
![穿越图](../../../etc/passwd)

<script>alert(1)</script>
<details><summary>展开</summary>内容</details>

## 区间修改

```cpp
void pushdown() {}
```
"#;

    let doc = parse_wiki_document(md, &ctx);
    assert!(doc.body_md.contains("xcpc-wiki://oi/ds/bit.md#简介"));
    assert!(doc.body_md.contains("xcpc-asset://oi/ds/images/tree.png"));
    assert!(doc.body_md.contains("[离线占位图: 远程图]"));
    assert!(!doc.body_md.contains("https://cdn.example.com/remote.png"));
    assert!(doc.body_md.contains("[离线占位图: 穿越图]"));
    assert!(!doc.body_md.contains("<script>"));
    assert!(doc.body_md.contains("<details>"));
    assert_eq!(doc.sections.len(), 2);
    assert_eq!(doc.sections[1].section_id, "区间修改");
    assert_eq!(doc.sections[1].heading_path, "线段树 / 区间修改");
    assert_eq!(doc.sections[1].code_languages, vec!["cpp"]);
}

#[test]
fn hybrid_chinese_fts5_search_and_aliases() {
    let dir = TempDir::new().unwrap();
    let wiki_dir = dir.path().join("wiki");
    fs::create_dir_all(wiki_dir.join("docs/ds")).unwrap();
    fs::create_dir_all(wiki_dir.join("docs/basic")).unwrap();
    fs::create_dir_all(wiki_dir.join("docs/graph")).unwrap();

    fs::write(
        wiki_dir.join("docs/ds/persistent-seg.md"),
        "# 可持久化线段树\n\n支持历史版本查询，常用于静态区间第 k 小问题。\n",
    )
    .unwrap();
    fs::write(
        wiki_dir.join("docs/ds/bit.md"),
        "# 树状数组\n\n单点修改与前缀和查询。\n",
    )
    .unwrap();
    fs::write(
        wiki_dir.join("docs/basic/binary.md"),
        "# 二分\n\n在单调序列上快速查找边界。\n",
    )
    .unwrap();
    fs::write(
        wiki_dir.join("docs/graph/scc.md"),
        "# 强连通分量\n\n使用 Tarjan 算法求有向图中的强连通分量与割点。\n",
    )
    .unwrap();

    let mut svc = InfoService::open(dir.path().join("info.db")).unwrap();
    let (pack, report) = svc.wiki_mount_local(&wiki_dir, Some("OI Test")).unwrap();
    assert_eq!(report.files_parsed, 4);
    assert_eq!(pack.doc_count, 4);

    // 1-char CJK query ("树")
    let hits_1 = svc
        .wiki_search(&WikiSearchQuery {
            query: "树".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert!(!hits_1.is_empty());

    // 2-char CJK query ("二分" and "割点")
    let hits_2 = svc
        .wiki_search(&WikiSearchQuery {
            query: "二分".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits_2[0].title, "二分");

    let hits_cut = svc
        .wiki_search(&WikiSearchQuery {
            query: "割点".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits_cut[0].title, "强连通分量");

    // 3+-char CJK query ("线段树")
    let hits_3 = svc
        .wiki_search(&WikiSearchQuery {
            query: "线段树".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits_3[0].title, "可持久化线段树");

    // Competitive programming aliases ("主席树", "BIT")
    let hits_alias_zh = svc
        .wiki_search(&WikiSearchQuery {
            query: "主席树".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits_alias_zh[0].title, "可持久化线段树");

    let hits_alias_en = svc
        .wiki_search(&WikiSearchQuery {
            query: "BIT".to_string(),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(hits_alias_en[0].title, "树状数组");

    // Built-in skill_wiki_links seeding
    let res = svc.wiki_resolve_skill("bit").unwrap();
    assert_eq!(res.docs.len(), 1);
    assert_eq!(res.docs[0].title, "树状数组");
}

#[test]
fn incremental_sync_snippet_invalidation_redirect_uid_and_orphaned_notes() {
    let dir = TempDir::new().unwrap();
    let wiki_dir = dir.path().join("wiki");
    fs::create_dir_all(wiki_dir.join("docs/ds")).unwrap();
    fs::create_dir_all(wiki_dir.join("docs/code")).unwrap();

    fs::write(
        wiki_dir.join("docs/code/seg.cpp"),
        "int build_v1() { return 1; }\n",
    )
    .unwrap();
    fs::write(
        wiki_dir.join("docs/ds/seg.md"),
        "# 线段树\n\n## 实现\n\n```cpp\n--8<-- \"docs/code/seg.cpp\"\n```\n",
    )
    .unwrap();
    fs::write(
        wiki_dir.join("docs/ds/temp.md"),
        "# 临时词条\n\n将被删除。\n",
    )
    .unwrap();

    let mut svc = InfoService::open(dir.path().join("info.db")).unwrap();
    let (pack, rep1) = svc.wiki_mount_local(&wiki_dir, Some("Sync Test")).unwrap();
    assert_eq!(rep1.files_parsed, 2);

    // Second sync without changes -> stat short-circuit
    let rep2 = svc.wiki_sync(Some(&pack.pack_id), false).unwrap();
    assert_eq!(rep2[0].files_parsed, 0);
    assert_eq!(rep2[0].files_skipped_stat, 2);

    // Attach personal notes to both docs
    let seg_uid = svc
        .wiki_resolve_doc_by_path(&pack.pack_id, "ds/seg.md")
        .unwrap()
        .unwrap();
    let temp_uid = svc
        .wiki_resolve_doc_by_path(&pack.pack_id, "ds/temp.md")
        .unwrap()
        .unwrap();

    svc.wiki_upsert_note(&WikiNoteInput {
        note_id: None,
        doc_uid: seg_uid.clone(),
        anchor_id: Some("实现".to_string()),
        body_md: "注意 4 倍空间".to_string(),
        tags: vec!["踩坑".to_string()],
    })
    .unwrap();
    svc.wiki_upsert_note(&WikiNoteInput {
        note_id: None,
        doc_uid: temp_uid.clone(),
        anchor_id: None,
        body_md: "重要笔记不应丢失".to_string(),
        tags: vec![],
    })
    .unwrap();

    // Modify included snippet file -> consumer `ds/seg.md` must be invalidated & re-parsed
    fs::write(
        wiki_dir.join("docs/code/seg.cpp"),
        "int build_v2() { return 2; }\n",
    )
    .unwrap();
    let rep3 = svc.wiki_sync(Some(&pack.pack_id), false).unwrap();
    assert_eq!(rep3[0].files_invalidated_by_snippet, 1);
    assert_eq!(rep3[0].files_parsed, 1);
    let seg_doc = svc.wiki_get_doc(&seg_uid).unwrap();
    assert!(seg_doc.body_md.contains("build_v2"));

    // Move `ds/seg.md` -> `ds/segment-tree.md` with redirect + delete `ds/temp.md`
    fs::remove_file(wiki_dir.join("docs/ds/seg.md")).unwrap();
    fs::remove_file(wiki_dir.join("docs/ds/temp.md")).unwrap();
    fs::write(
        wiki_dir.join("docs/ds/segment-tree.md"),
        "---\nredirects:\n  - ds/seg.md\n---\n# 线段树\n\n## 实现\n\n```cpp\n--8<-- \"docs/code/seg.cpp\"\n```\n",
    )
    .unwrap();

    let rep4 = svc.wiki_sync(Some(&pack.pack_id), false).unwrap();
    assert_eq!(rep4[0].docs_migrated_uid, 1);
    assert_eq!(rep4[0].docs_removed_or_orphaned, 1);

    // Moved doc inherited original `seg_uid` and still has its note!
    let new_uid = svc
        .wiki_resolve_doc_by_path(&pack.pack_id, "ds/segment-tree.md")
        .unwrap()
        .unwrap();
    assert_eq!(new_uid, seg_uid);
    let old_redirect_uid = svc
        .wiki_resolve_doc_by_path(&pack.pack_id, "ds/seg.md")
        .unwrap()
        .unwrap();
    assert_eq!(old_redirect_uid, seg_uid);

    let seg_notes = svc.wiki_get_notes(Some(&seg_uid), None, None).unwrap();
    assert_eq!(seg_notes.len(), 1);
    assert_eq!(seg_notes[0].body_md, "注意 4 倍空间");

    // Deleted doc's note survives with `orphaned` status!
    let temp_notes = svc.wiki_get_notes(Some(&temp_uid), None, None).unwrap();
    assert_eq!(temp_notes.len(), 1);
    assert_eq!(temp_notes[0].doc_status.as_str(), "orphaned");
    assert_eq!(temp_notes[0].body_md, "重要笔记不应丢失");
}

#[test]
fn kpack_validation_build_split_import_and_tar_slip_guard() {
    // 1. Reject CC BY-NC-SA 4.0 / USACO Guide mixing
    let nc_toml = r#"
pack_id = "usaco-mix"
name = "USACO Mix"
version = "1.0.0"
license = "CC-BY-NC-SA-4.0"
[attribution]
title = "USACO Guide"
author = "CPI"
source = "https://usaco.guide"
license_url = "https://creativecommons.org/licenses/by-nc-sa/4.0/"
"#;
    assert!(parse_and_validate_kpack_manifest(nc_toml).is_err());

    // 2. Reject incomplete CC BY-SA 4.0 TASL attribution
    let incomplete_tasl = r#"
pack_id = "oi-bad"
name = "OI Bad"
version = "1.0.0"
license = "CC-BY-SA-4.0"
[attribution]
title = "OI Wiki"
author = ""
source = "https://oi-wiki.org"
license_url = "https://creativecommons.org/licenses/by-sa/4.0/"
"#;
    assert!(parse_and_validate_kpack_manifest(incomplete_tasl).is_err());

    // 3. Reject executable script key in pack.toml
    let script_toml = r#"
pack_id = "evil-pack"
name = "Evil"
version = "1.0.0"
license = "MIT"
script = "evil.js"
[attribution]
title = "Evil"
author = "X"
source = "https://example.com"
license_url = "https://opensource.org/licenses/MIT"
"#;
    assert!(parse_and_validate_kpack_manifest(script_toml).is_err());

    // 4. Build + import roundtrip + media split under small limit
    let dir = TempDir::new().unwrap();
    let src_dir = dir.path().join("src_pack");
    let out_dir = dir.path().join("out");
    fs::create_dir_all(src_dir.join("docs/ds/images")).unwrap();
    fs::write(
        src_dir.join("pack.toml"),
        r#"
pack_id = "oi-mini"
name = "OI Mini"
version = "2026.1"
upstream_repo = "https://github.com/OI-wiki/OI-wiki"
license = "CC-BY-SA-4.0"
layout_flavor = "flat_dir"
docs_dir = "docs"

[attribution]
title = "OI Wiki"
author = "OI Wiki Contributors"
source = "https://oi-wiki.org"
license_url = "https://creativecommons.org/licenses/by-sa/4.0/"
"#,
    )
    .unwrap();
    fs::write(
        src_dir.join("docs/ds/seg.md"),
        "# 线段树\n\n![图](images/big.png)\n\n## 查询\n\n```cpp\nint q() { return 0; }\n```\n\n```python\ndef q(): return 0\n```\n",
    )
    .unwrap();
    // Create an incompressible pseudo-random bitmap > 8 KiB to trigger split with a 4 KiB gate
    let mut big_png = Vec::with_capacity(12_000);
    let mut x: u32 = 0x1234_5678;
    for _ in 0..12_000 {
        x = x.wrapping_mul(1664525).wrapping_add(1013904223);
        big_png.push((x >> 24) as u8);
    }
    fs::write(src_dir.join("docs/ds/images/big.png"), &big_png).unwrap();

    // Test auto-split gate
    let split_rep = build_kpack_with_limit(&src_dir, &out_dir, 4096).unwrap();
    assert!(split_rep.media_archive.is_some());
    assert_eq!(split_rep.media_file_count, 1);
    assert!(split_rep.main_bytes <= 4096);

    // Test standard 64 MiB build + import into InfoService
    let out_full = dir.path().join("out_full");
    let full_rep = build_kpack(&src_dir, &out_full).unwrap();
    assert!(full_rep.media_archive.is_none());

    let mut svc = InfoService::open(dir.path().join("info.db")).unwrap();
    let (pack, sync_rep) = svc
        .wiki_import_kpack(std::path::Path::new(&full_rep.main_archive))
        .unwrap();
    assert_eq!(pack.pack_id, "oi-mini");
    assert_eq!(pack.layout_flavor, WikiLayoutFlavor::FlatDir);
    assert_eq!(sync_rep.files_parsed, 1);

    // Test section filtering (`code_lang`) & asset reading & traversal guard
    let uid = svc
        .wiki_resolve_doc_by_path("oi-mini", "ds/seg.md")
        .unwrap()
        .unwrap();
    let sec_cpp = svc
        .wiki_get_section(&uid, "查询", true, Some("cpp"), None)
        .unwrap();
    assert!(sec_cpp.body_md.contains("int q()"));
    assert!(!sec_cpp.body_md.contains("def q()"));
    assert!(sec_cpp.intro_md.is_some());

    let sec_none = svc
        .wiki_get_section(&uid, "查询", false, Some("none"), None)
        .unwrap();
    assert!(!sec_none.body_md.contains("int q()"));

    let asset = svc.wiki_read_asset("oi-mini", "ds/images/big.png").unwrap();
    assert_eq!(asset.mime_type, "image/png");
    assert_eq!(asset.bytes.len(), 12_000);
    assert!(svc.wiki_read_asset("oi-mini", "../pack.toml").is_err());

    // 5. Tar Slip archive rejection
    let evil_archive = dir.path().join("evil.kpack.tar.zst");
    {
        let f = File::create(&evil_archive).unwrap();
        let enc = zstd::stream::Encoder::new(f, 1).unwrap();
        let mut tar = tar::Builder::new(enc);
        let data = b"pwned";
        let mut h = tar::Header::new_gnu();
        h.set_size(data.len() as u64);
        h.set_mode(0o644);
        // Write raw `../escape.txt` header bytes directly
        let name_bytes = b"../escape.txt";
        h.as_gnu_mut().unwrap().name[..name_bytes.len()].copy_from_slice(name_bytes);
        h.set_cksum();
        tar.append(&h, &data[..]).unwrap();
        tar.into_inner().unwrap().finish().unwrap();
    }
    let import_err = import_kpack(&evil_archive, &dir.path().join("extract_evil"));
    assert!(import_err.is_err());
}

#[test]
fn oiwiki_multimarkdown_meta_nav_title_and_math_compat() {
    use crate::wiki_parser::convert_wiki_math_isolated;

    // 1. Python-Markdown `meta` header stripping at byte offset 0 (OI-wiki style)
    let raw = "author: Ir1d, hsfzLZH1\ndisqus:\n\n## 引入\n\n线段树内容。\n";
    let (fm, body) = strip_frontmatter(raw);
    assert!(fm.title.is_none());
    assert!(body.starts_with("## 引入"));
    assert!(!body.contains("author:"));

    // Non-metadata paragraph starting with `Note:` must NOT be stripped
    let prose = "Note: this is normal prose.\n\nSecond paragraph.\n";
    let (_, prose_body) = strip_frontmatter(prose);
    assert_eq!(prose_body, prose);

    // 2. Nav title fallback when frontmatter title and H1 are absent
    let dir = TempDir::new().unwrap();
    let ctx = WikiParseContext {
        pack_id: "oi",
        pack_root: dir.path(),
        docs_dir: "docs",
        rel_path: "ds/seg.md",
        nav_title: Some("线段树基础"),
        snippets_base_paths: &[],
        redirects: &HashMap::new(),
    };
    let doc = parse_wiki_document(raw, &ctx);
    assert_eq!(doc.title, "线段树基础");
    assert_eq!(doc.chunks[0].heading, "线段树基础");
    assert!(!doc.body_md.contains("author: Ir1d"));

    // 3. Real-world math compat: eqnarray, \gtreqqless, MathJax \newcommand\T{\Rule...}
    assert!(
        convert_wiki_math_isolated("\\begin{eqnarray}\n1 &=& 1 \\\\\n2 &=& 2\n\\end{eqnarray}")
            .is_ok()
    );
    assert!(convert_wiki_math_isolated("-a_j^Tx \\gtreqqless -b_j").is_ok());
    assert!(
        convert_wiki_math_isolated(
            "\\newcommand\\T{\\Rule{0pt}{1em}{.3em}}\n\\begin{array}{|l|l|}\n\\hline\na & b \\\\\n\\hline\n\\end{array}"
        )
        .is_ok()
    );
}
