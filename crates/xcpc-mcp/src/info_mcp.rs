//! Phase 9A read-only MCP tools for the Info Hub (`<dataDir>/info.db`).
//!
//! Security boundary (§7, §9.2):
//! - Strictly read-only: reads local `<dataDir>/info.db` cache only, never performs network
//!   requests or mutates sources/items/nav.
//! - All 4 tools are permitted under `--read-only`.

use std::str::FromStr;

use serde_json::{Map, Value, json};
use xcpc_info::{
    BoardContestQuery, BoardRuleSet, DB_FILENAME, FeedQuery, InfoService, NavListResult, NavQuery,
    SourceKind, StandingsOptions, compute_standings,
};

use crate::mcp::{
    Server, ToolErr, fail, opt_bool, opt_str, reject_unknown_keys, req_str, structured,
};

fn resolve_info_db_path() -> Result<std::path::PathBuf, ToolErr> {
    let dir = xcpc_sync::default_data_dir().ok_or_else(|| {
        fail(
            "data_dir",
            "could not determine XCPC data directory; set XCPC_DATA_DIR",
        )
    })?;
    Ok(dir.join(DB_FILENAME))
}

fn opt_usize(args: &Map<String, Value>, key: &str) -> Result<Option<usize>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n
            .as_u64()
            .and_then(|v| usize::try_from(v).ok())
            .map(Some)
            .ok_or_else(|| format!("'{key}' must be a non-negative integer")),
        Some(_) => Err(format!("'{key}' must be a non-negative integer")),
    }
}

fn opt_i32(args: &Map<String, Value>, key: &str) -> Result<Option<i32>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n
            .as_i64()
            .and_then(|v| i32::try_from(v).ok())
            .map(Some)
            .ok_or_else(|| format!("'{key}' must be an integer")),
        Some(_) => Err(format!("'{key}' must be an integer")),
    }
}

fn opt_u64(args: &Map<String, Value>, key: &str) -> Result<Option<u64>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Number(n)) => n
            .as_u64()
            .map(Some)
            .ok_or_else(|| format!("'{key}' must be a non-negative integer")),
        Some(_) => Err(format!("'{key}' must be a non-negative integer")),
    }
}

impl Server {
    pub(crate) fn tool_info_list_sources(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(args, &["kind", "enabled_only"], "info_list_sources")
            .map_err(|m| fail("invalid_arguments", m))?;
        let kind_str = opt_str(args, "kind").map_err(|m| fail("invalid_arguments", m))?;
        let enabled_only = opt_bool(args, "enabled_only")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);

        let kind = match kind_str.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => Some(SourceKind::from_str(raw).map_err(|e| {
                fail(
                    "invalid_arguments",
                    format!(
                        "{e} (expected feed_url|nav_url|declarative_feed|plugin_feed|plugin_nav|xcpcio_board|clics_board|srk_board|local_board|plugin_board)"
                    ),
                )
            })?),
            None => None,
        };

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Ok(structured(json!({ "sources": [] })));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let sources = svc
            .list_sources(kind, enabled_only)
            .map_err(|e| fail("db", e.to_string()))?;
        Ok(structured(json!({ "sources": sources })))
    }

    pub(crate) fn tool_info_list_items(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(
            args,
            &["source_id", "unread_only", "starred_only", "query", "limit"],
            "info_list_items",
        )
        .map_err(|m| fail("invalid_arguments", m))?;
        let source_id = opt_str(args, "source_id")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let unread_only = opt_bool(args, "unread_only")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);
        let starred_only = opt_bool(args, "starred_only")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);
        let query = opt_str(args, "query")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let limit = opt_usize(args, "limit")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(20)
            .clamp(1, 100);

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Ok(structured(json!({ "items": [] })));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let items = svc
            .list_items(&FeedQuery {
                source_id,
                unread_only,
                starred_only,
                query,
                limit: Some(limit),
                offset: None,
            })
            .map_err(|e| fail("db", e.to_string()))?;
        Ok(structured(json!({ "items": items })))
    }

    pub(crate) fn tool_info_get_item(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(args, &["id"], "info_get_item")
            .map_err(|m| fail("invalid_arguments", m))?;
        let id = req_str(args, "id").map_err(|m| fail("invalid_arguments", m))?;

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Err(fail("not_found", format!("item not found: {id}")));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let item = svc
            .get_item(&id)
            .map_err(|e| fail("db", e.to_string()))?
            .ok_or_else(|| fail("not_found", format!("item not found: {id}")))?;
        Ok(structured(json!({ "item": item })))
    }

    pub(crate) fn tool_info_list_nav(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(args, &["category", "query", "pinned_only"], "info_list_nav")
            .map_err(|m| fail("invalid_arguments", m))?;
        let category = opt_str(args, "category")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let query = opt_str(args, "query")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let pinned_only = opt_bool(args, "pinned_only")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            let empty = NavListResult {
                pinned: Vec::new(),
                categories: Vec::new(),
            };
            return Ok(structured(json!({
                "pinned": empty.pinned,
                "categories": empty.categories,
            })));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let nav = svc
            .list_nav(&NavQuery {
                category,
                query,
                pinned_only,
            })
            .map_err(|e| fail("db", e.to_string()))?;
        Ok(structured(json!({
            "pinned": nav.pinned,
            "categories": nav.categories,
        })))
    }

    pub(crate) fn tool_info_list_boards(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(
            args,
            &[
                "source_id",
                "query",
                "year",
                "category",
                "cached_only",
                "limit",
            ],
            "info_list_boards",
        )
        .map_err(|m| fail("invalid_arguments", m))?;
        let source_id = opt_str(args, "source_id")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let query = opt_str(args, "query")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let year = opt_i32(args, "year").map_err(|m| fail("invalid_arguments", m))?;
        let category = opt_str(args, "category")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let cached_only = opt_bool(args, "cached_only")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);
        let limit = opt_usize(args, "limit")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(20)
            .clamp(1, 100);

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Ok(structured(json!({ "contests": [] })));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let contests = svc
            .list_board_contests(&BoardContestQuery {
                source_id,
                query,
                year,
                category,
                cached_only,
                limit: Some(limit),
                offset: None,
            })
            .map_err(|e| fail("db", e.to_string()))?;
        Ok(structured(json!({ "contests": contests })))
    }

    pub(crate) fn tool_info_get_board_summary(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(
            args,
            &[
                "contest_id",
                "team_query",
                "org_query",
                "group_filter",
                "rule_set",
                "cutoff_minutes",
                "apply_freeze",
                "top_n",
            ],
            "info_get_board_summary",
        )
        .map_err(|m| fail("invalid_arguments", m))?;
        let contest_id = req_str(args, "contest_id").map_err(|m| fail("invalid_arguments", m))?;
        let team_query = opt_str(args, "team_query")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let org_query = opt_str(args, "org_query")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let group_filter = opt_str(args, "group_filter")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let rule_set_str = opt_str(args, "rule_set").map_err(|m| fail("invalid_arguments", m))?;
        let rule_set = match rule_set_str
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(raw) => {
                BoardRuleSet::from_str(raw).map_err(|e| fail("invalid_arguments", e.to_string()))?
            }
            None => BoardRuleSet::Original,
        };
        let cutoff_minutes =
            opt_u64(args, "cutoff_minutes").map_err(|m| fail("invalid_arguments", m))?;
        let apply_freeze = opt_bool(args, "apply_freeze")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(false);
        let top_n = opt_usize(args, "top_n")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(10)
            .clamp(1, 50);

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Err(fail(
                "not_found",
                format!("board contest not found: {contest_id}"),
            ));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let summary = svc
            .get_board_contest_meta(&contest_id)
            .map_err(|e| fail("db", e.to_string()))?
            .ok_or_else(|| {
                fail(
                    "not_found",
                    format!("board contest not found: {contest_id}"),
                )
            })?;
        if !summary.is_cached {
            return Err(fail(
                "not_cached",
                format!(
                    "contest '{contest_id}' is indexed but its full standings data is not cached locally (MCP tools are strictly offline/read-only)"
                ),
            ));
        }
        let data = svc
            .load_board_contest_data(&contest_id, false)
            .map_err(|e| fail("db", e.to_string()))?;
        let standings = compute_standings(
            &data,
            &StandingsOptions {
                cutoff_seconds: cutoff_minutes.map(|m| m.saturating_mul(60)),
                apply_freeze,
                rule_set,
                group_filter: group_filter.as_deref(),
                team_query: team_query.as_deref(),
                org_query: org_query.as_deref(),
                virtual_team: None,
            },
        );
        let matched_count = standings.rows.len();
        let matched_rows: Vec<_> = standings.rows.into_iter().take(top_n).collect();
        Ok(structured(json!({
            "contest_id": standings.contest_id,
            "title": standings.title,
            "year": summary.year,
            "category": summary.category,
            "rule_set": standings.rule_set,
            "cutoff_seconds": standings.cutoff_seconds,
            "duration_seconds": standings.duration_seconds,
            "is_frozen": standings.is_frozen,
            "total_teams": standings.total_teams,
            "medal_lines": standings.medal_lines,
            "problem_stats": standings.problem_stats,
            "matched_count": matched_count,
            "matched_rows": matched_rows,
        })))
    }

    pub(crate) fn tool_info_list_vp_sessions(
        &mut self,
        args: &Map<String, Value>,
    ) -> Result<Value, ToolErr> {
        reject_unknown_keys(args, &["contest_id", "limit"], "info_list_vp_sessions")
            .map_err(|m| fail("invalid_arguments", m))?;
        let contest_id = opt_str(args, "contest_id")
            .map_err(|m| fail("invalid_arguments", m))?
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let limit = opt_usize(args, "limit")
            .map_err(|m| fail("invalid_arguments", m))?
            .unwrap_or(20)
            .clamp(1, 100);

        let db_path = resolve_info_db_path()?;
        if !db_path.exists() {
            return Ok(structured(json!({ "sessions": [] })));
        }
        let svc = InfoService::open(&db_path).map_err(|e| fail("db", e.to_string()))?;
        let sessions = svc
            .list_vp_sessions(contest_id.as_deref(), Some(limit))
            .map_err(|e| fail("db", e.to_string()))?;
        Ok(structured(json!({ "sessions": sessions })))
    }
}

pub(crate) fn info_tools() -> Value {
    json!([
        {
            "name": "info_list_sources",
            "title": "List Info Hub sources",
            "description": "Read-only list of configured native and plugin information sources cached in `<dataDir>/info.db` (name, kind, enabled status, last sync time).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": [
                            "feed_url",
                            "nav_url",
                            "declarative_feed",
                            "plugin_feed",
                            "plugin_nav",
                            "xcpcio_board",
                            "clics_board",
                            "srk_board",
                            "local_board",
                            "plugin_board"
                        ],
                        "description": "Optional source kind filter."
                    },
                    "enabled_only": {
                        "type": "boolean",
                        "description": "When true, return only enabled sources."
                    }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_list_items",
            "title": "List Info Hub feed items",
            "description": "Read-only list of cached dynamic feed item summaries from `<dataDir>/info.db` (omits full Markdown body to keep context compact). Supports source, unread, starred, and FTS5 query filters.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source_id": {
                        "type": "string",
                        "description": "Optional source ID filter."
                    },
                    "unread_only": {
                        "type": "boolean",
                        "description": "When true, return only unread items."
                    },
                    "starred_only": {
                        "type": "boolean",
                        "description": "When true, return only starred items."
                    },
                    "query": {
                        "type": "string",
                        "description": "Optional full-text search query (FTS5)."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 100,
                        "description": "Maximum number of items to return (default 20, max 100)."
                    }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_get_item",
            "title": "Get Info Hub feed item",
            "description": "Read-only lookup of a single dynamic feed item from `<dataDir>/info.db`, including full metadata and sanitized Markdown `content_md`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": {
                        "type": "string",
                        "description": "Feed item ID (`<source_id>::<stable_item_key>`)."
                    }
                },
                "required": ["id"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_list_nav",
            "title": "List Info Hub navigation entries",
            "description": "Read-only aggregated view of cached directory categories (including `layout` and `column_labels`), entries (`url`, `copy_value`, `copy_label`, `meta`, `note`, `detail`), custom links, and pinned markers from `<dataDir>/info.db`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "category": {
                        "type": "string",
                        "description": "Optional category ID filter."
                    },
                    "query": {
                        "type": "string",
                        "description": "Optional keyword filter across title, description, URL, copy_value, meta, note, detail, and tags."
                    },
                    "pinned_only": {
                        "type": "boolean",
                        "description": "When true, return only pinned entries."
                    }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_list_boards",
            "title": "List indexed contest boards",
            "description": "Read-only search over indexed contest scoreboards in `<dataDir>/info.db` (title, year, category, problem count, local cache status). Never performs network requests.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source_id": {
                        "type": "string",
                        "description": "Optional board source ID filter."
                    },
                    "query": {
                        "type": "string",
                        "description": "Optional keyword filter across contest title and ID."
                    },
                    "year": {
                        "type": "integer",
                        "description": "Optional contest year filter (e.g. 2025)."
                    },
                    "category": {
                        "type": "string",
                        "description": "Optional contest category filter (`icpc`, `ccpc`, `provincial`, `invitational`, `custom`)."
                    },
                    "cached_only": {
                        "type": "boolean",
                        "description": "When true, return only contests whose full standings payload is cached locally."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 100,
                        "description": "Maximum number of contests to return (default 20, max 100)."
                    }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_get_board_summary",
            "title": "Get contest board summary",
            "description": "Read-only offline summary of a locally cached contest scoreboard: medal cutoff lines (gold/silver/bronze), per-problem solve statistics and first bloods, and top or filtered team/organization rankings.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "contest_id": {
                        "type": "string",
                        "description": "Indexed contest ID (`<source_id>::<contest_key>`)."
                    },
                    "team_query": {
                        "type": "string",
                        "description": "Optional substring filter on team name."
                    },
                    "org_query": {
                        "type": "string",
                        "description": "Optional substring filter on organization/school."
                    },
                    "group_filter": {
                        "type": "string",
                        "description": "Optional group ID filter (e.g. `official`, `unofficial`, `girl`)."
                    },
                    "rule_set": {
                        "type": "string",
                        "enum": ["original", "icpc", "ccpc2026"],
                        "description": "Optional scoring ruleset override (default `original`)."
                    },
                    "cutoff_minutes": {
                        "type": "integer",
                        "minimum": 0,
                        "description": "Optional cutoff time in minutes from contest start."
                    },
                    "apply_freeze": {
                        "type": "boolean",
                        "description": "When true, apply contest freeze window."
                    },
                    "top_n": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 50,
                        "description": "Maximum number of matched team rows to include (default 10, max 50)."
                    }
                },
                "required": ["contest_id"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        },
        {
            "name": "info_list_vp_sessions",
            "title": "List local VP sessions",
            "description": "Read-only list of local Virtual Participation (VP) history from `<dataDir>/info.db`, including contest title, team name, final rank/medal, solved count, penalty, and post-contest Markdown review notes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "contest_id": {
                        "type": "string",
                        "description": "Optional contest ID filter."
                    },
                    "limit": {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": 100,
                        "description": "Maximum number of VP sessions to return (default 20, max 100)."
                    }
                },
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": true, "destructiveHint": false, "idempotentHint": true }
        }
    ])
}
