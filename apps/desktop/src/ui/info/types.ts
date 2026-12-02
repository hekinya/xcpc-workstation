// TypeScript types matching `crates/xcpc-info/src/model.rs` JSON payloads.

import type { LocalizedText } from "../i18n";

export type InfoSubTab = "feed" | "nav";

export type SourceKind =
  | "feed_url"
  | "nav_url"
  | "declarative_feed"
  | "plugin_feed"
  | "plugin_nav";

export interface InfoSource {
  id: string;
  kind: SourceKind;
  name: string;
  url?: string | null;
  plugin_id?: string | null;
  enabled: boolean;
  ttl_seconds: number;
  etag?: string | null;
  last_modified?: string | null;
  body_hash?: string | null;
  last_synced_at?: number | null;
  last_error?: string | null;
  consecutive_failures: number;
  next_retry_at?: number | null;
  config_json?: string | null;
  created_at: number;
}

export interface InfoItemSummary {
  id: string;
  source_id: string;
  source_name?: string | null;
  external_id: string;
  title: string;
  url: string;
  author?: string | null;
  published_at?: number | null;
  fetched_at: number;
  summary_md: string;
  tags: string[];
  is_read: boolean;
  is_starred: boolean;
}

export interface InfoItem extends InfoItemSummary {
  content_md: string;
}

export interface NavEntry {
  id: string;
  source_id?: string | null;
  source_name?: string | null;
  category: string;
  category_label: LocalizedText;
  title: string;
  url: string;
  description: LocalizedText;
  tags: string[];
  sort_order: number;
  is_pinned: boolean;
  is_custom: boolean;
}

export interface NavCategoryGroup {
  id: string;
  label: LocalizedText;
  order: number;
  entries: NavEntry[];
}

export interface NavListResult {
  pinned: NavEntry[];
  categories: NavCategoryGroup[];
}

export type SyncStatus =
  | "updated"
  | "not_modified"
  | "unchanged_hash"
  | "skipped_cooldown"
  | "error";

export interface SyncResult {
  source_id: string;
  status: SyncStatus;
  items_upserted: number;
  items_pruned: number;
  warnings: string[];
  error?: string | null;
}

export interface OpmlImportReport {
  added: InfoSource[];
  skipped_duplicates: number;
  warnings: string[];
}

export type FeedStatusFilter = "all" | "unread" | "starred";
