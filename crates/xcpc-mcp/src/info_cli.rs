//! Phase 9A CLI (`xcpc info ...`) for Info Hub source management, syncing, dynamic feeds,
//! navigation, and OPML import/export.

use std::path::PathBuf;
use std::process::ExitCode;
use std::str::FromStr;
use std::sync::Arc;

use clap::Subcommand;
use serde_json::json;
use xcpc_info::{
    CustomNavInput, DB_FILENAME, FeedQuery, InfoError, InfoService,
    LocalizedText as InfoLocalizedText, NavEntry, NavQuery, SourceKind,
};
use xcpc_plugin::{PluginManager, SystemKeyringStore, UreqHttpClient};

use crate::{Cli, Fatal, resolve_data_dir};

#[derive(Subcommand)]
pub(crate) enum InfoCommand {
    /// Manage native and plugin info sources.
    Sources {
        #[command(subcommand)]
        action: InfoSourcesCommand,
    },
    /// Sync one or all enabled info sources (native, declarative, and enabled/trusted plugins).
    Sync {
        /// Sync only a specific source ID.
        #[arg(long)]
        source: Option<String>,
        /// Force sync even if within TTL cooldown or backoff window.
        #[arg(long)]
        force: bool,
    },
    /// Browse and manage dynamic feed items.
    Feed {
        #[command(subcommand)]
        action: InfoFeedCommand,
    },
    /// Browse and manage aggregated navigation entries and custom links.
    Nav {
        #[command(subcommand)]
        action: InfoNavCommand,
    },
    /// Import or export native RSS/Atom feeds via OPML 2.0.
    Opml {
        #[command(subcommand)]
        action: InfoOpmlCommand,
    },
}

#[derive(Subcommand)]
pub(crate) enum InfoSourcesCommand {
    /// List configured native and plugin info sources.
    List {
        /// Optional kind filter (`feed_url`, `nav_url`, `declarative_feed`, `plugin_feed`, `plugin_nav`).
        #[arg(long)]
        kind: Option<String>,
        /// Show only enabled sources.
        #[arg(long)]
        enabled_only: bool,
    },
    /// Add a native RSS/Atom/JSON Feed URL source.
    #[command(name = "add-feed")]
    AddFeed {
        /// HTTPS feed URL (loopback http:// allowed for local testing).
        url: String,
        /// Optional display name.
        #[arg(long)]
        name: Option<String>,
        /// Refresh TTL in seconds (default 1800, minimum 60).
        #[arg(long)]
        ttl: Option<i64>,
    },
    /// Add a remote HTTPS or local file navigation manifest source (TOML/JSON).
    #[command(name = "add-nav")]
    AddNav {
        /// HTTPS URL or local file path to a navigation manifest.
        url_or_path: String,
        /// Optional display name.
        #[arg(long)]
        name: Option<String>,
        /// Refresh TTL in seconds (default 1800, minimum 60).
        #[arg(long)]
        ttl: Option<i64>,
    },
    /// Enable an info source.
    Enable {
        /// Source ID.
        id: String,
    },
    /// Disable an info source.
    Disable {
        /// Source ID.
        id: String,
    },
    /// Remove an info source.
    Remove {
        /// Source ID.
        id: String,
    },
    /// Configure query-time keyword filters for a dynamic feed source.
    #[command(name = "set-filter")]
    SetFilter {
        /// Source ID.
        id: String,
        /// Keywords to exclude (repeatable or comma-separated).
        #[arg(long = "exclude")]
        exclude: Vec<String>,
        /// Keywords to require (repeatable or comma-separated).
        #[arg(long = "include")]
        include: Vec<String>,
        /// Clear all filter keywords for this source.
        #[arg(long)]
        clear: bool,
    },
}

#[derive(Subcommand)]
pub(crate) enum InfoFeedCommand {
    /// List dynamic feed item summaries.
    List {
        /// Filter by source ID.
        #[arg(long)]
        source: Option<String>,
        /// Show only unread items.
        #[arg(long)]
        unread: bool,
        /// Show only starred items.
        #[arg(long)]
        starred: bool,
        /// Full-text search query (FTS5).
        #[arg(long)]
        query: Option<String>,
        /// Maximum number of items to return (default 50, max 200).
        #[arg(long)]
        limit: Option<usize>,
    },
    /// Display a single dynamic feed item (metadata and sanitized Markdown content).
    Read {
        /// Item ID.
        item_id: String,
    },
    /// Mark one item or all items (optionally in one source) as read.
    #[command(name = "mark-read")]
    MarkRead {
        /// Item ID to mark as read (omit when using `--all`).
        item_id: Option<String>,
        /// Mark all matching items as read.
        #[arg(long)]
        all: bool,
        /// Restrict `--all` to a single source ID.
        #[arg(long)]
        source: Option<String>,
    },
    /// Star or unstar a dynamic feed item.
    Star {
        /// Item ID.
        item_id: String,
        /// Remove star instead of starring.
        #[arg(long)]
        off: bool,
    },
}

#[derive(Subcommand)]
pub(crate) enum InfoNavCommand {
    /// List aggregated navigation categories, entries, and pinned items.
    List {
        /// Filter by category ID.
        #[arg(long)]
        category: Option<String>,
        /// Filter by keyword across title, description, URL, and tags.
        #[arg(long)]
        query: Option<String>,
        /// Show only pinned entries.
        #[arg(long)]
        pinned: bool,
    },
    /// Add a personal custom navigation link or copyable directory entry.
    Add {
        /// Display title.
        #[arg(long)]
        title: String,
        /// Target URL (`http://` or `https://`). At least one of `--url` or `--copy` is required.
        #[arg(long)]
        url: Option<String>,
        /// Copyable text value (e.g., QQ group number, invite code, command).
        #[arg(long = "copy")]
        copy_value: Option<String>,
        /// Optional label for the copyable value (e.g., `QQ 群`).
        #[arg(long = "copy-label")]
        copy_label: Option<String>,
        /// Optional metadata column text (e.g., season / organizer).
        #[arg(long)]
        meta: Option<String>,
        /// Optional short note column text (e.g., verification prompt).
        #[arg(long)]
        note: Option<String>,
        /// Optional expanded detail text.
        #[arg(long)]
        detail: Option<String>,
        /// Category ID (defaults to `custom`).
        #[arg(long)]
        category: Option<String>,
        /// Optional description.
        #[arg(long)]
        desc: Option<String>,
        /// Optional tags (repeatable).
        #[arg(long = "tag")]
        tags: Vec<String>,
    },
    /// Remove a personal custom navigation link.
    Remove {
        /// Custom navigation entry ID (e.g. `custom::...`).
        custom_id: String,
    },
    /// Pin a navigation entry.
    Pin {
        /// Entry ID (from any source or `custom::...`).
        entry_id: String,
    },
    /// Unpin a navigation entry.
    Unpin {
        /// Entry ID.
        entry_id: String,
    },
}

#[derive(Subcommand)]
pub(crate) enum InfoOpmlCommand {
    /// Import native feed sources from an OPML 2.0 XML file.
    Import {
        /// Path to `.opml` / `.xml` file.
        file: PathBuf,
    },
    /// Export native `feed_url` sources to an OPML 2.0 XML file.
    Export {
        /// Output `.opml` file path.
        file: PathBuf,
    },
}

fn info_fatal(err: InfoError) -> Fatal {
    let code = match &err {
        InfoError::NotFound(_) => "not_found",
        InfoError::InvalidUrl(_) => "invalid_url",
        InfoError::InvalidSource(_) => "invalid_source",
        InfoError::PayloadTooLarge { .. } => "payload_too_large",
        InfoError::Http(_) => "http",
        InfoError::Xml(_) => "xml",
        InfoError::Validation(_) => "validation",
        InfoError::Parse(_) => "parse",
        InfoError::Db(_) => "db",
        InfoError::Io(_) => "io",
        InfoError::Json(_) => "json",
        InfoError::Toml(_) => "toml",
    };
    Fatal {
        code,
        message: err.to_string(),
        human: None,
        exit_code: 2,
    }
}

fn format_nav_entry_line(e: &NavEntry) -> String {
    let mut parts = vec![e.id.clone(), e.title.clone()];
    if let Some(ref url) = e.url {
        parts.push(url.clone());
    }
    if let Some(ref copy) = e.copy_value {
        let label = e
            .copy_label
            .as_ref()
            .map(InfoLocalizedText::default_text)
            .filter(|s| !s.trim().is_empty());
        match label {
            Some(l) => parts.push(format!("{l}: {copy}")),
            None => parts.push(format!("copy={copy}")),
        }
    }
    if let Some(ref meta) = e.meta {
        let text = meta.default_text();
        if !text.trim().is_empty() {
            parts.push(format!("[{text}]"));
        }
    }
    if let Some(ref note) = e.note {
        let text = note.default_text();
        if !text.trim().is_empty() {
            parts.push(text);
        }
    }
    parts.join("\t")
}

pub(crate) fn run_info(cli: &Cli, action: &InfoCommand) -> Result<ExitCode, Fatal> {
    let data_dir = resolve_data_dir()?;
    let mut svc = InfoService::open(data_dir.join(DB_FILENAME)).map_err(info_fatal)?;
    let pm = PluginManager::new(&data_dir);

    match action {
        InfoCommand::Sources { action } => match action {
            InfoSourcesCommand::List { kind, enabled_only } => {
                let _ = xcpc_app::info::sync_plugins_into_info_service(&pm, &mut svc);
                let parsed_kind = match kind.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    Some(raw) => Some(SourceKind::from_str(raw).map_err(info_fatal)?),
                    None => None,
                };
                let sources = svc
                    .list_sources(parsed_kind, *enabled_only)
                    .map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "sources": sources,
                        }))
                        .expect("serializable")
                    );
                } else if sources.is_empty() {
                    println!("No info sources configured.");
                } else {
                    for s in &sources {
                        let state = if s.enabled { "enabled" } else { "disabled" };
                        let url = s.url.as_deref().unwrap_or("-");
                        println!("{}\t{}\t{}\t{}\t{}", s.id, s.kind, state, s.name, url);
                    }
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::AddFeed { url, name, ttl } => {
                let source = svc
                    .add_feed_source(url, name.as_deref(), *ttl)
                    .map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "source": source,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Added feed source {} ({})", source.id, source.name);
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::AddNav {
                url_or_path,
                name,
                ttl,
            } => {
                let source = svc
                    .add_nav_source(url_or_path, name.as_deref(), *ttl)
                    .map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "source": source,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Added nav source {} ({})", source.id, source.name);
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::Enable { id } => {
                let source = svc.set_source_enabled(id, true).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "source": source,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Enabled source {}", source.id);
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::Disable { id } => {
                let source = svc.set_source_enabled(id, false).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "source": source,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Disabled source {}", source.id);
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::Remove { id } => {
                let removed = svc.remove_source(id).map_err(info_fatal)?;
                if !removed {
                    return Err(Fatal {
                        code: "not_found",
                        message: format!("source not found: {id}"),
                        human: None,
                        exit_code: 2,
                    });
                }
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "removed": id,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Removed source {id}");
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoSourcesCommand::SetFilter {
                id,
                exclude,
                include,
                clear,
            } => {
                let _ = xcpc_app::info::sync_plugins_into_info_service(&pm, &mut svc);
                let split_kws = |raw: &[String]| -> Vec<String> {
                    raw.iter()
                        .flat_map(|s| s.split([',', '，', ';', '\n']))
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(ToOwned::to_owned)
                        .collect()
                };
                let filter = if *clear {
                    xcpc_info::SourceFilter::default()
                } else {
                    xcpc_info::SourceFilter {
                        exclude_keywords: split_kws(exclude),
                        include_keywords: split_kws(include),
                    }
                };
                let source = svc.set_source_filter(id, &filter).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "source": source,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!(
                        "Updated filter for {} (exclude={}, include={})",
                        source.id,
                        source.filter.exclude_keywords.len(),
                        source.filter.include_keywords.len()
                    );
                }
                Ok(ExitCode::SUCCESS)
            }
        },
        InfoCommand::Sync { source, force } => {
            let results = xcpc_app::info::sync_info_sources_with_host(
                &pm,
                &mut svc,
                source.as_deref(),
                *force,
                Arc::new(UreqHttpClient::new()),
                Arc::new(SystemKeyringStore::new()),
            )
            .map_err(info_fatal)?;
            if cli.json {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "ok": true,
                        "results": results,
                    }))
                    .expect("serializable")
                );
            } else if results.is_empty() {
                println!("No enabled info sources to sync.");
            } else {
                for r in &results {
                    match &r.error {
                        Some(err) => println!("{}\t{:?}\terror: {}", r.source_id, r.status, err),
                        None => println!(
                            "{}\t{:?}\tupserted={} pruned={}",
                            r.source_id, r.status, r.items_upserted, r.items_pruned
                        ),
                    }
                }
            }
            Ok(ExitCode::SUCCESS)
        }
        InfoCommand::Feed { action } => match action {
            InfoFeedCommand::List {
                source,
                unread,
                starred,
                query,
                limit,
            } => {
                let items = svc
                    .list_items(&FeedQuery {
                        source_id: source.clone(),
                        unread_only: *unread,
                        starred_only: *starred,
                        query: query.clone(),
                        limit: *limit,
                        offset: None,
                    })
                    .map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "items": items,
                        }))
                        .expect("serializable")
                    );
                } else if items.is_empty() {
                    println!("No feed items found.");
                } else {
                    for it in &items {
                        let read_mark = if it.is_read { " " } else { "*" };
                        let star_mark = if it.is_starred { "★" } else { " " };
                        println!("{read_mark}{star_mark} {}\t{}\t{}", it.id, it.title, it.url);
                    }
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoFeedCommand::Read { item_id } => {
                let item = svc
                    .get_item(item_id)
                    .map_err(info_fatal)?
                    .ok_or_else(|| Fatal {
                        code: "not_found",
                        message: format!("item not found: {item_id}"),
                        human: None,
                        exit_code: 2,
                    })?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "item": item,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("# {}", item.title);
                    println!("URL: {}", item.url);
                    if let Some(ref src) = item.source_name {
                        println!("Source: {src}");
                    }
                    if let Some(ref author) = item.author {
                        println!("Author: {author}");
                    }
                    println!();
                    if item.content_md.is_empty() {
                        println!("{}", item.summary_md);
                    } else {
                        println!("{}", item.content_md);
                    }
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoFeedCommand::MarkRead {
                item_id,
                all,
                source,
            } => {
                if *all {
                    let updated = svc.mark_all_read(source.as_deref()).map_err(info_fatal)?;
                    if cli.json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&json!({
                                "ok": true,
                                "all": true,
                                "source_id": source,
                                "updated": updated,
                            }))
                            .expect("serializable")
                        );
                    } else {
                        println!("Marked {updated} item(s) as read.");
                    }
                } else if let Some(id) = item_id {
                    let updated = svc.mark_read(id, true).map_err(info_fatal)?;
                    if !updated {
                        return Err(Fatal {
                            code: "not_found",
                            message: format!("item not found: {id}"),
                            human: None,
                            exit_code: 2,
                        });
                    }
                    if cli.json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&json!({
                                "ok": true,
                                "id": id,
                                "is_read": true,
                            }))
                            .expect("serializable")
                        );
                    } else {
                        println!("Marked {id} as read.");
                    }
                } else {
                    return Err(Fatal {
                        code: "invalid_arguments",
                        message: "specify either <item-id> or --all".to_owned(),
                        human: None,
                        exit_code: 2,
                    });
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoFeedCommand::Star { item_id, off } => {
                let is_starred = !*off;
                let updated = svc.set_starred(item_id, is_starred).map_err(info_fatal)?;
                if !updated {
                    return Err(Fatal {
                        code: "not_found",
                        message: format!("item not found: {item_id}"),
                        human: None,
                        exit_code: 2,
                    });
                }
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "id": item_id,
                            "is_starred": is_starred,
                        }))
                        .expect("serializable")
                    );
                } else if is_starred {
                    println!("Starred {item_id}.");
                } else {
                    println!("Unstarred {item_id}.");
                }
                Ok(ExitCode::SUCCESS)
            }
        },
        InfoCommand::Nav { action } => match action {
            InfoNavCommand::List {
                category,
                query,
                pinned,
            } => {
                let _ = xcpc_app::info::sync_plugins_into_info_service(&pm, &mut svc);
                let nav = svc
                    .list_nav(&NavQuery {
                        category: category.clone(),
                        query: query.clone(),
                        pinned_only: *pinned,
                    })
                    .map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "pinned": nav.pinned,
                            "categories": nav.categories,
                        }))
                        .expect("serializable")
                    );
                } else if nav.pinned.is_empty() && nav.categories.is_empty() {
                    println!("No navigation entries found.");
                } else {
                    if !nav.pinned.is_empty() {
                        println!("[Pinned]");
                        for e in &nav.pinned {
                            println!("  {}", format_nav_entry_line(e));
                        }
                    }
                    for cat in &nav.categories {
                        println!("[{} ({})]", cat.label.default_text(), cat.id);
                        for e in &cat.entries {
                            println!("  {}", format_nav_entry_line(e));
                        }
                    }
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoNavCommand::Add {
                title,
                url,
                copy_value,
                copy_label,
                meta,
                note,
                detail,
                category,
                desc,
                tags,
            } => {
                let has_url = url.as_deref().is_some_and(|s| !s.trim().is_empty());
                let has_copy = copy_value.as_deref().is_some_and(|s| !s.trim().is_empty());
                if !has_url && !has_copy {
                    return Err(Fatal {
                        code: "invalid_arguments",
                        message: "at least one of --url or --copy is required".to_owned(),
                        human: None,
                        exit_code: 2,
                    });
                }
                let input = CustomNavInput {
                    title: title.clone(),
                    url: url.clone(),
                    category: category.clone(),
                    description: desc.clone(),
                    tags: tags.clone(),
                    copy_value: copy_value.clone(),
                    copy_label: copy_label.clone(),
                    meta: meta.clone(),
                    note: note.clone(),
                    detail: detail.clone(),
                };
                let entry = svc.add_custom_nav(&input).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "entry": entry,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Added custom nav {} ({})", entry.id, entry.title);
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoNavCommand::Remove { custom_id } => {
                let removed = svc.remove_custom_nav(custom_id).map_err(info_fatal)?;
                if !removed {
                    return Err(Fatal {
                        code: "not_found",
                        message: format!("custom nav not found: {custom_id}"),
                        human: None,
                        exit_code: 2,
                    });
                }
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "removed": custom_id,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Removed custom nav {custom_id}");
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoNavCommand::Pin { entry_id } => {
                svc.pin_nav(entry_id).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "pinned": entry_id,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Pinned {entry_id}");
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoNavCommand::Unpin { entry_id } => {
                let removed = svc.unpin_nav(entry_id).map_err(info_fatal)?;
                if !removed {
                    return Err(Fatal {
                        code: "not_found",
                        message: format!("nav pin not found: {entry_id}"),
                        human: None,
                        exit_code: 2,
                    });
                }
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "unpinned": entry_id,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Unpinned {entry_id}");
                }
                Ok(ExitCode::SUCCESS)
            }
        },
        InfoCommand::Opml { action } => match action {
            InfoOpmlCommand::Import { file } => {
                let bytes = std::fs::read(file).map_err(|e| Fatal {
                    code: "io",
                    message: format!("failed to read {}: {e}", file.display()),
                    human: None,
                    exit_code: 2,
                })?;
                let report = svc.import_opml_bytes(&bytes).map_err(info_fatal)?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "added": report.added,
                            "skipped_duplicates": report.skipped_duplicates,
                            "warnings": report.warnings,
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!(
                        "Imported {} feed(s), skipped {} duplicate(s).",
                        report.added.len(),
                        report.skipped_duplicates
                    );
                }
                Ok(ExitCode::SUCCESS)
            }
            InfoOpmlCommand::Export { file } => {
                let xml = svc.export_opml_string(None).map_err(info_fatal)?;
                if let Some(parent) = file.parent()
                    && !parent.as_os_str().is_empty()
                {
                    let _ = std::fs::create_dir_all(parent);
                }
                std::fs::write(file, xml.as_bytes()).map_err(|e| Fatal {
                    code: "io",
                    message: format!("failed to write {}: {e}", file.display()),
                    human: None,
                    exit_code: 2,
                })?;
                if cli.json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&json!({
                            "ok": true,
                            "file": file.display().to_string(),
                            "bytes": xml.len(),
                        }))
                        .expect("serializable")
                    );
                } else {
                    println!("Exported OPML to {}", file.display());
                }
                Ok(ExitCode::SUCCESS)
            }
        },
    }
}
