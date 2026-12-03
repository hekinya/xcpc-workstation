// User-facing extension categories (Phase 9D §5.1): six buckets over the internal
// `PluginCapability` values. A plugin with several capabilities belongs to every matching
// category; unknown or missing capabilities fall into「其他」.

import type { MessageKey } from "./i18n";

export type ExtCategory = "tool" | "info" | "knowledge" | "oj" | "template" | "other";
export type ExtFilter = ExtCategory | "all";

export const EXT_CATEGORIES: readonly { id: ExtCategory; labelKey: MessageKey }[] = [
  { id: "tool", labelKey: "ext.cat.tool" },
  { id: "info", labelKey: "ext.cat.info" },
  { id: "knowledge", labelKey: "ext.cat.knowledge" },
  { id: "oj", labelKey: "ext.cat.oj" },
  { id: "template", labelKey: "ext.cat.template" },
  { id: "other", labelKey: "ext.cat.other" },
];

const CAPABILITY_CATEGORY: Record<string, ExtCategory> = {
  tool: "tool",
  commands: "tool",
  info_source: "info",
  knowledge_pack: "knowledge",
  oj_source: "oj",
  credentials: "oj",
  template: "template",
  training_pack: "other",
  importer: "other",
  exporter: "other",
};

/** Categories of a plugin, in `EXT_CATEGORIES` order and without duplicates. */
export function extCategoriesOf(capabilities: readonly string[] | undefined): ExtCategory[] {
  const hit = new Set<ExtCategory>();
  for (const cap of capabilities ?? []) hit.add(CAPABILITY_CATEGORY[cap] ?? "other");
  if (hit.size === 0) hit.add("other");
  return EXT_CATEGORIES.map((c) => c.id).filter((id) => hit.has(id));
}
