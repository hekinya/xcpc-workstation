//! Unified 3-tier cross-platform difficulty priority (z-index) resolver and native difficulty
//! display lookup.
//!
//! Resolution precedence for `(platform, problem_key, raw_rating)`:
//! 1. Per-problem user override in `<dataDir>/oj_sync.db` (`problem_priority_overrides`).
//! 2. Platform-level user override in `<dataDir>/sync_config.json` (`difficulty_priorities`):
//!    - `kind = "tiers"`: looks up `tiers[raw_rating]`;
//!    - `kind = "rating"`: computes `raw_rating + offset` when `offset` is set.
//! 3. Plugin manifest `[difficulty]` default:
//!    - `kind = "tiers"`: matched tier's `priority`;
//!    - `kind = "rating"`: matched tier's explicit `priority` if set, otherwise `raw_rating`;
//!    - Undeclared platform with `raw_rating`: falls back to `raw_rating`.

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use xcpc_plugin::{
    DifficultyKind, DifficultySpec, PluginCapability, PluginManager, PluginManifest,
};

use crate::config::{PlatformDifficultyPriority, SyncConfig};
use crate::db::{ProblemPriorityOverride, SyncDb};
use crate::error::Result;

/// Native display metadata for a problem's difficulty on its home platform.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NativeDifficultyDisplay {
    pub platform: String,
    pub raw_rating: i64,
    pub label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label_en: Option<String>,
    pub color: String,
    pub kind: DifficultyKind,
}

/// Resolves cross-platform z-index priorities and native difficulty display metadata.
#[derive(Debug, Clone, Default)]
pub struct DifficultyResolver {
    platform_specs: HashMap<String, DifficultySpec>,
    platform_overrides: HashMap<String, PlatformDifficultyPriority>,
    problem_overrides: HashMap<(String, String), i64>,
}

impl DifficultyResolver {
    /// Builds a resolver from explicit specs, platform overrides, and per-problem overrides.
    pub fn new(
        platform_specs: HashMap<String, DifficultySpec>,
        platform_overrides: HashMap<String, PlatformDifficultyPriority>,
        problem_overrides: HashMap<(String, String), i64>,
    ) -> Self {
        let specs = platform_specs
            .into_iter()
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v))
            .collect();
        let p_over = platform_overrides
            .into_iter()
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v))
            .collect();
        let prob_over = problem_overrides
            .into_iter()
            .map(|((p, k), v)| {
                (
                    (p.trim().to_ascii_lowercase(), k.trim().to_ascii_lowercase()),
                    v,
                )
            })
            .collect();
        Self {
            platform_specs: specs,
            platform_overrides: p_over,
            problem_overrides: prob_over,
        }
    }

    /// Builds a resolver from loaded plugin manifests, `SyncConfig`, and `SyncDb`.
    pub fn from_sources(
        manifests: &[PluginManifest],
        config: &SyncConfig,
        db: &SyncDb,
    ) -> Result<Self> {
        let mut specs = HashMap::new();
        for manifest in manifests {
            if let Some(ref diff) = manifest.difficulty {
                specs.insert(manifest.id.trim().to_ascii_lowercase(), diff.clone());
            }
        }
        let overrides = db.list_problem_priority_overrides(None)?;
        Ok(Self::from_parts(specs, config, &overrides))
    }

    /// Builds a resolver backed by built-in OJ plugin manifests (Codeforces, AtCoder),
    /// `SyncConfig`, and `SyncDb`. Used as the default when no `data_dir` is provided.
    pub fn from_builtin_and_db(config: &SyncConfig, db: &SyncDb) -> Result<Self> {
        let mut specs = HashMap::new();
        for builtin in xcpc_plugin::builtin::BUILTIN_PLUGINS {
            if let Ok(manifest) = PluginManifest::from_toml_str(builtin.manifest_toml)
                && let Some(diff) = manifest.difficulty
            {
                specs.insert(manifest.id.trim().to_ascii_lowercase(), diff);
            }
        }
        let overrides = db.list_problem_priority_overrides(None)?;
        Ok(Self::from_parts(specs, config, &overrides))
    }

    /// Builds a resolver by discovering all installed (and built-in) `oj_source` plugins
    /// under `data_dir`, combined with `config` and `db`.
    pub fn from_data_dir(data_dir: &Path, config: &SyncConfig, db: &SyncDb) -> Result<Self> {
        let mut specs = HashMap::new();
        let pm = PluginManager::new(data_dir);
        if let Ok(plugins) = pm.list_plugins() {
            for plugin in plugins {
                if plugin
                    .manifest
                    .capabilities
                    .contains(&PluginCapability::OjSource)
                    && let Some(diff) = plugin.manifest.difficulty
                {
                    specs.insert(plugin.manifest.id.trim().to_ascii_lowercase(), diff);
                }
            }
        } else {
            // Fall back to built-in manifests if plugin listing fails.
            for builtin in xcpc_plugin::builtin::BUILTIN_PLUGINS {
                if let Ok(manifest) = PluginManifest::from_toml_str(builtin.manifest_toml)
                    && let Some(diff) = manifest.difficulty
                {
                    specs.insert(manifest.id.trim().to_ascii_lowercase(), diff);
                }
            }
        }
        let overrides = db.list_problem_priority_overrides(None)?;
        Ok(Self::from_parts(specs, config, &overrides))
    }

    fn from_parts(
        specs: HashMap<String, DifficultySpec>,
        config: &SyncConfig,
        overrides: &[ProblemPriorityOverride],
    ) -> Self {
        let platform_overrides = config
            .difficulty_priorities
            .iter()
            .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.clone()))
            .collect();
        let problem_overrides = overrides
            .iter()
            .map(|row| {
                (
                    (
                        row.platform.trim().to_ascii_lowercase(),
                        row.problem_key.trim().to_ascii_lowercase(),
                    ),
                    row.priority,
                )
            })
            .collect();
        Self {
            platform_specs: specs,
            platform_overrides,
            problem_overrides,
        }
    }

    /// Returns the `[difficulty]` spec declared for `platform`, if any.
    pub fn difficulty_spec(&self, platform: &str) -> Option<&DifficultySpec> {
        self.platform_specs
            .get(&platform.trim().to_ascii_lowercase())
    }

    /// Returns `true` if the user has a per-problem priority override for `(platform, problem_key)`.
    pub fn has_problem_override(&self, platform: &str, problem_key: &str) -> bool {
        let p = platform.trim().to_ascii_lowercase();
        let k = problem_key.trim().to_ascii_lowercase();
        self.problem_overrides.contains_key(&(p, k))
    }

    /// Computes the effective cross-platform z-index priority following the 3-tier precedence chain:
    /// 1. Per-problem override in `oj_sync.db`
    /// 2. Platform-level user override in `sync_config.json`
    /// 3. Plugin manifest `[difficulty]` default (or `raw_rating` fallback)
    pub fn resolve_priority(
        &self,
        platform: &str,
        problem_key: &str,
        raw_rating: Option<i64>,
    ) -> Option<i64> {
        let p = platform.trim().to_ascii_lowercase();
        let k = problem_key.trim().to_ascii_lowercase();

        // Tier 1: Per-problem user override (highest precedence, even when raw_rating is None).
        if let Some(&override_prio) = self.problem_overrides.get(&(p.clone(), k)) {
            return Some(override_prio);
        }

        let raw = raw_rating?;
        let spec = self.platform_specs.get(&p);

        // Tier 2: Platform-level user override in sync_config.json.
        if let Some(plat_over) = self.platform_overrides.get(&p) {
            match spec.map(|s| s.kind) {
                Some(DifficultyKind::Tiers) => {
                    if let Some(&prio) = plat_over.tiers.get(&raw) {
                        return Some(prio);
                    }
                }
                Some(DifficultyKind::Rating) | None => {
                    if let Some(offset) = plat_over.offset {
                        return Some(raw.saturating_add(offset));
                    }
                    if let Some(&prio) = plat_over.tiers.get(&raw) {
                        return Some(prio);
                    }
                }
            }
        }

        // Tier 3: Plugin manifest [difficulty] default, fallback raw_rating.
        if let Some(spec) = spec {
            match spec.kind {
                DifficultyKind::Tiers => spec.match_tier(raw).and_then(|tier| tier.priority),
                DifficultyKind::Rating => {
                    if let Some(tier) = spec.match_tier(raw)
                        && let Some(prio) = tier.priority
                    {
                        return Some(prio);
                    }
                    Some(raw)
                }
            }
        } else {
            Some(raw)
        }
    }

    /// Resolves native difficulty display metadata (`label`, `label_en`, `color`, `kind`) for a
    /// problem's `raw_rating` on its home platform.
    pub fn resolve_display(
        &self,
        platform: &str,
        raw_rating: Option<i64>,
    ) -> Option<NativeDifficultyDisplay> {
        let raw = raw_rating?;
        let p = platform.trim().to_ascii_lowercase();
        let spec = self.platform_specs.get(&p)?;
        let tier = spec.match_tier(raw)?;
        Some(NativeDifficultyDisplay {
            platform: p,
            raw_rating: raw,
            label: tier.label.clone(),
            label_en: tier.label_en.clone(),
            color: tier.color.clone(),
            kind: spec.kind,
        })
    }
}
