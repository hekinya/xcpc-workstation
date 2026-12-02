//! End-to-end CLI and read-only MCP integration tests for Phase 9A Info Hub:
//! `xcpc info ...`, `xcpc plugin init --kind info-source`, and the 4 read-only MCP tools.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::thread;

use serde_json::{Value, json};

fn run_xcpc(ws: Option<&Path>, data_dir: &Path, args: &[&str]) -> Output {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_xcpc"));
    cmd.env("XCPC_DATA_DIR", data_dir);
    if let Some(w) = ws {
        cmd.arg("-w").arg(w);
    }
    cmd.args(args);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd.output().expect("spawn xcpc")
}

fn parse_json_stdout(out: &Output) -> Value {
    let s = String::from_utf8(out.stdout.clone()).expect("utf8 stdout");
    serde_json::from_str(&s).unwrap_or_else(|e| {
        panic!(
            "stdout is not valid JSON ({e}):\nstdout: {s}\nstderr: {}",
            String::from_utf8_lossy(&out.stderr)
        )
    })
}

fn spawn_single_http_server(
    body: &'static str,
    content_type: &'static str,
) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut buf = [0u8; 1024];
            let _ = stream.read(&mut buf);
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
        }
    });
    (format!("http://127.0.0.1:{}/feed.xml", addr.port()), handle)
}

#[test]
fn plugin_init_info_source_plain_and_vite() {
    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().join("data");
    fs::create_dir_all(&data_dir).unwrap();

    let plain_dir = tmp.path().join("my-info-pack");
    let out = run_xcpc(
        None,
        &data_dir,
        &[
            "plugin",
            "init",
            plain_dir.to_str().unwrap(),
            "--kind",
            "info-source",
            "--json",
        ],
    );
    assert!(
        out.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let json = parse_json_stdout(&out);
    assert_eq!(json["ok"], true);
    assert_eq!(json["kind"], "info-source");
    assert_eq!(json["vite"], false);
    assert!(plain_dir.join("manifest.toml").is_file());
    assert!(plain_dir.join("nav/starter.toml").is_file());

    let vite_dir = tmp.path().join("my-info-vite");
    let out2 = run_xcpc(
        None,
        &data_dir,
        &[
            "plugin",
            "init",
            vite_dir.to_str().unwrap(),
            "--kind",
            "info-source",
            "--vite",
            "--json",
        ],
    );
    assert!(
        out2.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&out2.stderr)
    );
    let json2 = parse_json_stdout(&out2);
    assert_eq!(json2["ok"], true);
    assert_eq!(json2["vite"], true);
    assert!(vite_dir.join("manifest.toml").is_file());
    assert!(vite_dir.join("src/index.ts").is_file());
}

#[test]
fn info_cli_end_to_end_sources_sync_feed_nav_opml_and_readonly_mcp() {
    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().join("data");
    let ws_dir = tmp.path().join("ws");
    fs::create_dir_all(&data_dir).unwrap();
    xcpc_storage::init_workspace(&ws_dir).unwrap();

    // 1. Local nav manifest file
    let nav_file = tmp.path().join("community-nav.toml");
    fs::write(
        &nav_file,
        r#"
schema_version = 1
name = "Community Nav"

[[categories]]
id = "oj"
name = { zh = "评测平台", en = "Online Judges" }
order = 1

[[entries]]
id = "qoj"
category = "oj"
title = "QOJ"
url = "https://qoj.ac"
description = "Universal Online Judge Archive"
tags = ["archive"]
"#,
    )
    .unwrap();

    let add_nav = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "sources",
            "add-nav",
            nav_file.to_str().unwrap(),
            "--name",
            "Community Nav",
            "--json",
        ],
    );
    assert!(
        add_nav.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&add_nav.stderr)
    );
    let nav_src = parse_json_stdout(&add_nav);
    assert_eq!(nav_src["ok"], true);
    let nav_src_id = nav_src["source"]["id"].as_str().unwrap().to_owned();

    // 2. Local loopback RSS feed
    let rss = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>XCPC News</title>
    <link>https://news.example.com/</link>
    <item>
      <guid>news-1</guid>
      <title>EC-Final 2026 Schedule</title>
      <link>https://news.example.com/ec-final-2026</link>
      <description>Registration opens tomorrow.</description>
      <content:encoded><![CDATA[<p>Registration opens <strong>tomorrow</strong>.</p>]]></content:encoded>
    </item>
  </channel>
</rss>"#;
    let (feed_url, server) = spawn_single_http_server(rss, "application/rss+xml; charset=utf-8");

    let add_feed = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "sources",
            "add-feed",
            &feed_url,
            "--name",
            "XCPC News",
            "--ttl",
            "600",
            "--json",
        ],
    );
    assert!(
        add_feed.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&add_feed.stderr)
    );
    let feed_src = parse_json_stdout(&add_feed);
    let feed_src_id = feed_src["source"]["id"].as_str().unwrap().to_owned();

    // 3. Sync all sources
    let sync = run_xcpc(None, &data_dir, &["info", "sync", "--force", "--json"]);
    assert!(
        sync.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&sync.stderr)
    );
    let sync_json = parse_json_stdout(&sync);
    assert_eq!(sync_json["ok"], true);
    let _ = server.join();

    // 4. Feed list, read, star, mark-read
    let feed_list = run_xcpc(
        None,
        &data_dir,
        &[
            "info", "feed", "list", "--unread", "--query", "EC-Final", "--json",
        ],
    );
    assert!(feed_list.status.success());
    let feed_list_json = parse_json_stdout(&feed_list);
    let items = feed_list_json["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    let item_id = items[0]["id"].as_str().unwrap().to_owned();

    let feed_read = run_xcpc(
        None,
        &data_dir,
        &["info", "feed", "read", &item_id, "--json"],
    );
    assert!(feed_read.status.success());
    let read_json = parse_json_stdout(&feed_read);
    assert!(
        read_json["item"]["content_md"]
            .as_str()
            .unwrap()
            .contains("**tomorrow**")
    );

    let star = run_xcpc(
        None,
        &data_dir,
        &["info", "feed", "star", &item_id, "--json"],
    );
    assert!(star.status.success());
    assert_eq!(parse_json_stdout(&star)["is_starred"], true);

    let mark_all = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "feed",
            "mark-read",
            "--all",
            "--source",
            &feed_src_id,
            "--json",
        ],
    );
    assert!(mark_all.status.success());
    assert_eq!(parse_json_stdout(&mark_all)["updated"], 1);

    // 5. Nav add, pin, list
    let add_custom = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "nav",
            "add",
            "--title",
            "AtCoder",
            "--url",
            "https://atcoder.jp",
            "--category",
            "oj",
            "--desc",
            "ABC / ARC / AGC",
            "--json",
        ],
    );
    assert!(add_custom.status.success());
    let custom_id = parse_json_stdout(&add_custom)["entry"]["id"]
        .as_str()
        .unwrap()
        .to_owned();

    let pin = run_xcpc(
        None,
        &data_dir,
        &["info", "nav", "pin", &custom_id, "--json"],
    );
    assert!(pin.status.success());

    let nav_list = run_xcpc(
        None,
        &data_dir,
        &["info", "nav", "list", "--pinned", "--json"],
    );
    assert!(nav_list.status.success());
    let nav_list_json = parse_json_stdout(&nav_list);
    assert_eq!(nav_list_json["pinned"].as_array().unwrap().len(), 1);

    // 6. OPML export + import
    let opml_out = tmp.path().join("exported.opml");
    let exp = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "opml",
            "export",
            opml_out.to_str().unwrap(),
            "--json",
        ],
    );
    assert!(exp.status.success());
    assert!(opml_out.is_file());

    let imp = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "opml",
            "import",
            opml_out.to_str().unwrap(),
            "--json",
        ],
    );
    assert!(imp.status.success());
    let imp_json = parse_json_stdout(&imp);
    assert_eq!(imp_json["skipped_duplicates"], 1);

    // 7. Read-only MCP tools over stdio (`xcpc mcp --read-only`)
    let mut child = Command::new(env!("CARGO_BIN_EXE_xcpc"))
        .env("XCPC_DATA_DIR", &data_dir)
        .arg("-w")
        .arg(&ws_dir)
        .arg("--read-only")
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn xcpc mcp");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let send_rpc = |stdin: &mut std::process::ChildStdin,
                    reader: &mut BufReader<std::process::ChildStdout>,
                    req: Value|
     -> Value {
        writeln!(stdin, "{}", serde_json::to_string(&req).unwrap()).unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("valid JSON-RPC response")
    };

    // Initialize MCP
    let init_resp = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "1.0" }
            }
        }),
    );
    assert!(init_resp["result"].is_object());

    // 7a. info_list_sources
    let resp_sources = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "info_list_sources", "arguments": { "enabled_only": true } }
        }),
    );
    assert_ne!(resp_sources["result"]["isError"], true);
    let mcp_sources = resp_sources["result"]["structuredContent"]["sources"]
        .as_array()
        .unwrap();
    assert!(mcp_sources.iter().any(|s| s["id"] == feed_src_id));
    assert!(mcp_sources.iter().any(|s| s["id"] == nav_src_id));

    // 7b. info_list_items (must omit content_md)
    let resp_items = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {
                "name": "info_list_items",
                "arguments": { "starred_only": true, "limit": 5 }
            }
        }),
    );
    assert_ne!(resp_items["result"]["isError"], true);
    let mcp_items = resp_items["result"]["structuredContent"]["items"]
        .as_array()
        .unwrap();
    assert_eq!(mcp_items.len(), 1);
    assert_eq!(mcp_items[0]["id"], item_id);
    assert!(mcp_items[0].get("content_md").is_none());

    // 7c. info_get_item (must include content_md)
    let resp_item = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": { "name": "info_get_item", "arguments": { "id": item_id } }
        }),
    );
    assert_ne!(resp_item["result"]["isError"], true);
    assert!(
        resp_item["result"]["structuredContent"]["item"]["content_md"]
            .as_str()
            .unwrap()
            .contains("**tomorrow**")
    );

    // 7d. info_list_nav
    let resp_nav = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": { "name": "info_list_nav", "arguments": { "category": "oj" } }
        }),
    );
    assert_ne!(resp_nav["result"]["isError"], true);
    let mcp_pinned = resp_nav["result"]["structuredContent"]["pinned"]
        .as_array()
        .unwrap();
    assert_eq!(mcp_pinned.len(), 1);
    assert_eq!(mcp_pinned[0]["title"], "AtCoder");

    drop(stdin);
    let _ = child.wait();

    // 8. Source disable/enable/remove and custom nav unpin/remove
    assert!(
        run_xcpc(
            None,
            &data_dir,
            &["info", "sources", "disable", &nav_src_id, "--json"]
        )
        .status
        .success()
    );
    assert!(
        run_xcpc(
            None,
            &data_dir,
            &["info", "sources", "enable", &nav_src_id, "--json"]
        )
        .status
        .success()
    );
    assert!(
        run_xcpc(
            None,
            &data_dir,
            &["info", "sources", "remove", &nav_src_id, "--json"]
        )
        .status
        .success()
    );
    assert!(
        run_xcpc(
            None,
            &data_dir,
            &["info", "nav", "unpin", &custom_id, "--json"]
        )
        .status
        .success()
    );
    assert!(
        run_xcpc(
            None,
            &data_dir,
            &["info", "nav", "remove", &custom_id, "--json"]
        )
        .status
        .success()
    );
}

#[test]
fn info_nav_table_plugin_and_copy_only_custom_nav_cli_and_mcp() {
    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().join("data");
    let ws_dir = tmp.path().join("ws");
    let plugin_src = tmp.path().join("table-pack");
    fs::create_dir_all(&data_dir).unwrap();
    xcpc_storage::init_workspace(&ws_dir).unwrap();

    // 1. Install a declarative table nav_pack plugin via `xcpc plugin install`.
    fs::create_dir_all(plugin_src.join("nav")).unwrap();
    fs::write(
        plugin_src.join("manifest.toml"),
        r#"
id = "table-pack"
name = "Table Pack"
version = "1.0.0"
capabilities = ["info_source"]

[[nav_packs]]
id = "groups"
name = { zh = "赛事群", en = "Contest Groups" }
entry = "nav/groups.toml"
"#,
    )
    .unwrap();
    fs::write(
        plugin_src.join("nav/groups.toml"),
        r#"
schema_version = 1
name = "Contest Groups"

[[categories]]
id = "groups"
name = { zh = "赛事群", en = "Contest Groups" }
order = 1
layout = "table"

[categories.column_labels]
copy = { zh = "群号", en = "Group ID" }
meta = { zh = "赛季", en = "Season" }
note = { zh = "备注", en = "Note" }

[[entries]]
id = "ccpc-harbin"
category = "groups"
title = "CCPC 哈尔滨站"
copy_value = "55667788"
copy_label = { zh = "QQ 群", en = "QQ" }
meta = { zh = "2026 赛季", en = "2026 Season" }
note = { zh = "队名验证", en = "Team Name" }
detail = { zh = "包含赛程与热身赛安排", en = "Schedule and warmup details" }
tags = ["ccpc"]
"#,
    )
    .unwrap();

    let inst = run_xcpc(
        None,
        &data_dir,
        &["plugin", "install", plugin_src.to_str().unwrap(), "--json"],
    );
    assert!(
        inst.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&inst.stderr)
    );

    // 2. Add a copy-only custom nav entry (without --url) and verify missing both --url and --copy fails.
    let bad = run_xcpc(
        None,
        &data_dir,
        &["info", "nav", "add", "--title", "Broken", "--json"],
    );
    assert!(!bad.status.success());

    let add_copy = run_xcpc(
        None,
        &data_dir,
        &[
            "info",
            "nav",
            "add",
            "--title",
            "校队训练群",
            "--copy",
            "11223344",
            "--copy-label",
            "QQ 群",
            "--meta",
            "长期有效",
            "--note",
            "学号+姓名",
            "--detail",
            "日常组队与题解讨论",
            "--category",
            "groups",
            "--json",
        ],
    );
    assert!(
        add_copy.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&add_copy.stderr)
    );
    let copy_entry = parse_json_stdout(&add_copy);
    assert_eq!(copy_entry["ok"], true);
    assert!(copy_entry["entry"].get("url").is_none());
    assert_eq!(copy_entry["entry"]["copy_value"], "11223344");
    assert_eq!(copy_entry["entry"]["meta"], "长期有效");

    // 3. Check plain-text `xcpc info nav list` handles optional URL and prints copy/meta/note.
    let list_text = run_xcpc(None, &data_dir, &["info", "nav", "list"]);
    assert!(list_text.status.success());
    let stdout = String::from_utf8(list_text.stdout).unwrap();
    assert!(stdout.contains("55667788"), "stdout: {stdout}");
    assert!(stdout.contains("11223344"), "stdout: {stdout}");
    assert!(stdout.contains("长期有效"), "stdout: {stdout}");

    // 4. Verify `info_list_nav` MCP tool under `--read-only` returns full table/copy fields & searches by copy_value/meta.
    let mut child = Command::new(env!("CARGO_BIN_EXE_xcpc"))
        .env("XCPC_DATA_DIR", &data_dir)
        .arg("-w")
        .arg(&ws_dir)
        .arg("--read-only")
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn xcpc mcp");

    let mut stdin = child.stdin.take().unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());

    let send_rpc = |stdin: &mut std::process::ChildStdin,
                    reader: &mut BufReader<std::process::ChildStdout>,
                    req: Value|
     -> Value {
        writeln!(stdin, "{}", serde_json::to_string(&req).unwrap()).unwrap();
        stdin.flush().unwrap();
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        serde_json::from_str(&line).expect("valid JSON-RPC response")
    };

    let _ = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "test", "version": "1.0" }
            }
        }),
    );

    // Search by copy_value
    let by_copy = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": { "name": "info_list_nav", "arguments": { "query": "55667788" } }
        }),
    );
    assert_ne!(by_copy["result"]["isError"], true);
    let cat = &by_copy["result"]["structuredContent"]["categories"][0];
    assert_eq!(cat["layout"], "table");
    assert_eq!(cat["column_labels"]["copy"]["zh"], "群号");
    let entry = &cat["entries"][0];
    assert_eq!(entry["title"], "CCPC 哈尔滨站");
    assert_eq!(entry["copy_value"], "55667788");
    assert_eq!(entry["meta"]["zh"], "2026 赛季");
    assert_eq!(entry["note"]["zh"], "队名验证");
    assert_eq!(entry["detail"]["zh"], "包含赛程与热身赛安排");

    // Search by meta
    let by_meta = send_rpc(
        &mut stdin,
        &mut reader,
        json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "info_list_nav", "arguments": { "query": "长期有效" } }
        }),
    );
    assert_ne!(by_meta["result"]["isError"], true);
    let entries = by_meta["result"]["structuredContent"]["categories"][0]["entries"]
        .as_array()
        .unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["title"], "校队训练群");
    assert_eq!(entries[0]["copy_value"], "11223344");

    drop(stdin);
    let _ = child.wait();
}
