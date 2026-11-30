// Pure TypeScript types & helpers for declarative OJ native difficulty, rating scales,
// and 3-tier priority overrides (Phase 8E). Free of `nsh` runtime imports for headless tests.

import { ratingTier } from "../logic";

export type DifficultyKind = "rating" | "tiers";

export interface DifficultyTierSpec {
  min?: number | null;
  value?: number | null;
  label: string;
  label_en?: string | null;
  color: string;
  priority?: number | null;
}

export interface DifficultySpec {
  kind: DifficultyKind;
  tiers: DifficultyTierSpec[];
}

export interface RatingTierSpec {
  min: number;
  label: string;
  label_en?: string | null;
  color: string;
}

export interface RatingSpec {
  tiers: RatingTierSpec[];
}

export interface OjWebLoginSpec {
  login_url: string;
  origin?: string | null;
  check_js?: string | null;
  extract_handle_js?: string | null;
}

export interface OjMetaSpec {
  short_name?: string | null;
  handle_placeholder?: string | null;
  handle_placeholder_en?: string | null;
  slug_prefix?: string | null;
  web_login?: OjWebLoginSpec | null;
}

export interface PlatformDifficultyPriority {
  tiers?: Record<string, number>;
  offset?: number | null;
}

export interface OjPlatformMetadata {
  plugin_id: string;
  name: string;
  enabled: boolean;
  pending_trust?: boolean;
  difficulty?: DifficultySpec | null;
  rating?: RatingSpec | null;
  oj?: OjMetaSpec | null;
  user_priority?: PlatformDifficultyPriority | null;
}

export interface ResolvedDifficultyBadge {
  text: string;
  color: string;
  /** True when the color is a raw CSS hex string (from plugin manifest) rather than a CF tier token. */
  isNativeColor: boolean;
}

/** Parses the JSON returned by `preview.ojPlatformsMetadata().reportJson`. */
export function parseOjPlatformsMetadata(json: string | null | undefined): OjPlatformMetadata[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { platforms?: unknown };
    if (!parsed || !Array.isArray(parsed.platforms)) return [];
    return parsed.platforms.filter(
      (item): item is OjPlatformMetadata =>
        !!item && typeof item === "object" && typeof (item as { plugin_id?: unknown }).plugin_id === "string",
    );
  } catch {
    return [];
  }
}

/** Builds a lowercase `plugin_id -> OjPlatformMetadata` lookup map. */
export function indexOjPlatformsMetadata(list: readonly OjPlatformMetadata[]): Map<string, OjPlatformMetadata> {
  const map = new Map<string, OjPlatformMetadata>();
  for (const item of list) {
    map.set(item.plugin_id.trim().toLowerCase(), item);
  }
  return map;
}

/** Parses an optional JSON string from `PluginSummaryJs` (`difficultyJson` / `ratingJson` / `ojJson`). */
export function parseJsonOpt<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Matches a problem's native `raw_rating` against a platform's `[difficulty]` spec. */
export function matchDifficultyTier(spec: DifficultySpec | null | undefined, rawRating: number): DifficultyTierSpec | null {
  if (!spec || !Array.isArray(spec.tiers) || spec.tiers.length === 0) return null;
  if (spec.kind === "tiers") {
    return spec.tiers.find((t) => t.value != null && t.value === rawRating) ?? null;
  }
  let matched = spec.tiers[0];
  for (const tier of spec.tiers) {
    if (tier.min != null && rawRating >= tier.min) {
      matched = tier;
    }
  }
  return matched;
}

/** Matches an account/contest numeric `rating` against a platform's `[rating]` spec. */
export function matchRatingTier(spec: RatingSpec | null | undefined, rating: number): RatingTierSpec | null {
  if (!spec || !Array.isArray(spec.tiers) || spec.tiers.length === 0) return null;
  let matched = spec.tiers[0];
  for (const tier of spec.tiers) {
    if (rating >= tier.min) {
      matched = tier;
    }
  }
  return matched;
}

/** Picks the localized tier label (`label_en` in English when provided, else `label`). */
export function localizedTierLabel(
  tier: { label: string; label_en?: string | null },
  isEn: boolean,
): string {
  if (isEn && tier.label_en && tier.label_en.trim() !== "") return tier.label_en;
  return tier.label;
}

/** Converts a `#RGB` or `#RRGGBB` hex color to a soft translucent pill background. */
export function hexToSoftBg(hex: string | null | undefined, dark: boolean): string {
  if (!hex) return dark ? "rgba(161,161,170,0.14)" : "rgba(113,113,122,0.10)";
  const clean = hex.trim().replace(/^#/, "");
  let r = 113;
  let g = 113;
  let b = 122;
  if (clean.length === 3 && /^[0-9a-fA-F]{3}$/.test(clean)) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  } else {
    return dark ? "rgba(161,161,170,0.14)" : "rgba(113,113,122,0.10)";
  }
  const alpha = dark ? 0.2 : 0.12;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Converges raw OJ native hex colors into a restrained, precision HSL palette so dots, labels,
 * and rating curves share consistent saturation and legibility without neon primaries (`#FF0000`,
 * `#00FF00`, `#0000FF`) or unreadable dark inks (`#0e1d69`):
 * - Light mode: saturation capped at `<= 0.56`, lightness clamped to `[0.34, 0.46]`.
 * - Dark mode: saturation capped at `<= 0.62`, lightness clamped to `[0.62, 0.74]`.
 */
export function readableNativeColor(hex: string, dark: boolean): string {
  const clean = hex.trim().replace(/^#/, "");
  let r: number;
  let g: number;
  let b: number;
  if (clean.length === 3 && /^[0-9a-fA-F]{3}$/.test(clean)) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  } else {
    return hex;
  }

  // RGB (0..255) -> HSL (h in [0, 360), s & l in [0, 1])
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) {
      h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    } else if (max === gn) {
      h = ((bn - rn) / d + 2) * 60;
    } else {
      h = ((rn - gn) / d + 4) * 60;
    }
  }

  const s2 = dark ? Math.min(s, 0.62) : Math.min(s, 0.56);
  const l2 = dark ? Math.min(0.74, Math.max(0.62, l)) : Math.min(0.46, Math.max(0.34, l));

  // HSL -> RGB
  const c = (1 - Math.abs(2 * l2 - 1)) * s2;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l2 - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) {
    r1 = c;
    g1 = x;
  } else if (h < 120) {
    r1 = x;
    g1 = c;
  } else if (h < 180) {
    g1 = c;
    b1 = x;
  } else if (h < 240) {
    g1 = x;
    b1 = c;
  } else if (h < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round((v + m) * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

/**
 * Resolves native display label & color for a problem's difficulty.
 *
 * Rules (Phase 8E §3.1 / §3.5):
 * 1. If pre-resolved `label` and `color` from Core (`difficulty_label`/`difficulty_color`) are present,
 *    use them directly (respecting `tiers` vs `rating`: for `rating` platforms the numeric rating is shown
 *    when `rating` is provided and `kind === "rating"`, whereas `tiers` shows the tier label).
 * 2. Otherwise look up the platform's `[difficulty]` metadata.
 * 3. NEVER fall back to Codeforces `ratingTier` for non-Codeforces platforms!
 *    Only pure-local problems without a platform (or explicit `"codeforces"` when metadata is not yet loaded)
 *    may use the default CF tier scale.
 */
export function resolveNativeDifficulty(params: {
  rating?: number | null;
  platform?: string | null;
  label?: string | null;
  labelEn?: string | null;
  color?: string | null;
  metadataByPlatform?: ReadonlyMap<string, OjPlatformMetadata>;
  isEn?: boolean;
}): ResolvedDifficultyBadge | null {
  const { rating, platform, label, labelEn, color, metadataByPlatform, isEn = false } = params;
  const platKey = platform?.trim().toLowerCase() ?? "";
  const meta = platKey ? metadataByPlatform?.get(platKey) : undefined;
  const spec = meta?.difficulty ?? null;

  // 1. Pre-resolved label & color from backend (SubmissionViewRow / MatchedProblemRef / HeatmapCell)
  if (color && (label || rating != null)) {
    const resolvedLabel = isEn && labelEn && labelEn.trim() !== "" ? labelEn : label;
    const text =
      spec?.kind === "rating" && rating != null
        ? String(rating)
        : resolvedLabel && resolvedLabel.trim() !== ""
          ? resolvedLabel
          : rating != null
            ? String(rating)
            : "";
    if (text) {
      return { text, color, isNativeColor: true };
    }
  }

  if (rating == null) return null;

  // 2. Platform metadata `[difficulty]`
  if (spec) {
    const tier = matchDifficultyTier(spec, rating);
    if (spec.kind === "tiers") {
      if (tier) {
        return {
          text: localizedTierLabel(tier, isEn),
          color: tier.color,
          isNativeColor: true,
        };
      }
      // Unmatched discrete tier value: show raw value in neutral color, never CF scale.
      return { text: String(rating), color: "#71717A", isNativeColor: true };
    }
    // kind === "rating"
    return {
      text: String(rating),
      color: tier?.color ?? "#71717A",
      isNativeColor: true,
    };
  }

  // 3. Explicit non-CF platform without loaded metadata: neutral display, NEVER CF ratingTier.
  if (platKey && platKey !== "codeforces" && platKey !== "local") {
    return { text: String(rating), color: "#71717A", isNativeColor: true };
  }

  // 4. Local problem without platform (or CF before metadata loads): use default numeric scale.
  return {
    text: String(rating),
    color: ratingTier(rating),
    isNativeColor: false,
  };
}

/**
 * Resolves native display label & color from a `[[source]].difficulty` string (Phase 8E B-7).
 * Numeric strings (e.g. `"1900"`) delegate to `resolveNativeDifficulty`; tier labels (e.g. `"入门"`)
 * match the platform's `[difficulty]` tiers to recover the native color and localized label.
 */
export function resolveSourceDifficulty(params: {
  difficulty?: string | null;
  platform?: string | null;
  metadataByPlatform?: ReadonlyMap<string, OjPlatformMetadata>;
  isEn?: boolean;
}): ResolvedDifficultyBadge | null {
  const raw = params.difficulty?.trim() ?? "";
  if (!raw) return null;
  if (/^-?\d+$/.test(raw)) {
    return resolveNativeDifficulty({
      rating: Number.parseInt(raw, 10),
      platform: params.platform,
      metadataByPlatform: params.metadataByPlatform,
      isEn: params.isEn,
    });
  }
  const platKey = params.platform?.trim().toLowerCase() ?? "";
  const spec = platKey ? params.metadataByPlatform?.get(platKey)?.difficulty ?? null : null;
  if (spec && spec.tiers.length > 0) {
    const lower = raw.toLowerCase();
    const matched = spec.tiers.find(
      (t) =>
        t.label.trim().toLowerCase() === lower ||
        (t.label_en != null && t.label_en.trim().toLowerCase() === lower),
    );
    if (matched) {
      return {
        text: localizedTierLabel(matched, params.isEn ?? false),
        color: matched.color,
        isNativeColor: true,
      };
    }
  }
  return { text: raw, color: "#71717A", isNativeColor: true };
}

/**
 * Resolves the native account/contest rating color for `platform` using its effective `[rating]` spec.
 * Never falls back to Codeforces `ratingTier` for non-CF platforms.
 */
export function resolveAccountRatingColor(
  platform: string | null | undefined,
  rating: number | null | undefined,
  metadataByPlatform?: ReadonlyMap<string, OjPlatformMetadata>,
): string | null {
  if (rating == null) return null;
  const platKey = platform?.trim().toLowerCase() ?? "";
  const meta = platKey ? metadataByPlatform?.get(platKey) : undefined;
  const ratingSpec = meta?.rating ?? null;
  if (ratingSpec) {
    const tier = matchRatingTier(ratingSpec, rating);
    return tier?.color ?? null;
  }
  return null;
}

/**
 * Builds rating chart horizontal background bands from a platform's `[rating]` spec.
 * Falls back to empty array when the platform has no `[rating]` spec.
 */
export function buildPlatformRatingBands(
  spec: RatingSpec | null | undefined,
  dark: boolean,
): { min: number; max: number; fill: string }[] {
  if (!spec || spec.tiers.length === 0) return [];
  const sorted = [...spec.tiers].sort((a, b) => a.min - b.min);
  const alpha = dark ? 0.06 : 0.05;
  return sorted.map((tier, idx) => {
    const nextMin = idx + 1 < sorted.length ? sorted[idx + 1].min : Math.max(tier.min + 1500, 4500);
    const clean = tier.color.trim().replace(/^#/, "");
    let fill = dark ? "rgba(161,161,170,0.05)" : "rgba(161,161,170,0.05)";
    if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      fill = `rgba(${r},${g},${b},${alpha})`;
    }
    return { min: tier.min, max: nextMin, fill };
  });
}

/** Returns the localized handle placeholder from `[oj]` metadata, or `fallback` when absent. */
export function resolveHandlePlaceholder(
  oj: OjMetaSpec | null | undefined,
  isEn: boolean,
  fallback: string,
): string {
  if (!oj) return fallback;
  if (isEn) {
    return oj.handle_placeholder_en?.trim() || oj.handle_placeholder?.trim() || fallback;
  }
  return oj.handle_placeholder?.trim() || oj.handle_placeholder_en?.trim() || fallback;
}
