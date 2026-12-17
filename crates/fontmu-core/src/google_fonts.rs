//! Google Fonts catalog browsing and installation (PRD §6.3).
//!
//! Uses the public, key-less endpoints that power fonts.google.com:
//! - `https://fonts.google.com/metadata/fonts` — full family catalog (~2,000 families)
//! - `https://fonts.google.com/download/list?family=…` — per-family file manifest
//!
//! The catalog is cached on disk and refreshed daily; a stale cache is used offline.

use crate::error::{CoreError, CoreResult};
use crate::models::Axis;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const METADATA_URL: &str = "https://fonts.google.com/metadata/fonts";
const DOWNLOAD_LIST_URL: &str = "https://fonts.google.com/download/list";
const CACHE_FILE: &str = "google-fonts-metadata.json";
const CACHE_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_FONT_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleFontEntry {
    pub family: String,
    pub category: String,
    /// Variant keys as used by Google Fonts: `"400"`, `"700i"`, …
    pub variants: Vec<String>,
    pub axes: Vec<Axis>,
    pub subsets: Vec<String>,
    pub designers: Vec<String>,
    pub popularity: u32,
    pub trending: u32,
    pub date_added: String,
    pub last_modified: String,
    pub primary_script: String,
    pub is_noto: bool,
    /// Installed by FontMu into its Google Fonts folder, or by the other FontMu edition.
    pub is_installed: bool,
    /// Installed only by the other FontMu edition (free app or App Store app), so this one
    /// can turn it off but not delete it.
    #[serde(default)]
    pub installed_elsewhere: bool,
    /// A family with the same name already exists in the local library.
    pub in_library: bool,
}

#[derive(Deserialize)]
struct RawCatalog {
    #[serde(rename = "familyMetadataList")]
    families: Vec<RawFamily>,
    #[serde(rename = "axisRegistry", default)]
    axis_registry: Vec<RawRegistryAxis>,
}

#[derive(Deserialize)]
struct RawRegistryAxis {
    tag: String,
    #[serde(rename = "displayName")]
    display_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawFamily {
    family: String,
    #[serde(default)]
    category: String,
    #[serde(default)]
    subsets: Vec<String>,
    #[serde(default)]
    fonts: HashMap<String, serde_json::Value>,
    #[serde(default)]
    axes: Vec<RawAxis>,
    #[serde(default)]
    designers: Vec<String>,
    #[serde(default)]
    popularity: u32,
    #[serde(default)]
    trending: u32,
    #[serde(default)]
    date_added: String,
    #[serde(default)]
    last_modified: String,
    #[serde(default)]
    primary_script: String,
    #[serde(default)]
    is_noto: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAxis {
    tag: String,
    min: f32,
    max: f32,
    default_value: f32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDownloadList {
    manifest: RawManifest,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawManifest {
    #[serde(default)]
    files: Vec<RawInlineFile>,
    #[serde(default)]
    file_refs: Vec<RawFileRef>,
}

#[derive(Deserialize)]
struct RawInlineFile {
    filename: String,
    contents: String,
}

#[derive(Deserialize)]
struct RawFileRef {
    filename: String,
    url: String,
}

/// Google's JSON endpoints prefix responses with `)]}'` to prevent JSON hijacking.
fn strip_xssi_prefix(raw: &str) -> &str {
    raw.trim_start()
        .strip_prefix(")]}'")
        .unwrap_or(raw)
        .trim_start()
}

/// Sort key for variant strings: weight first, upright before italic.
fn variant_sort_key(v: &str) -> (u32, bool) {
    let italic = v.ends_with('i');
    let weight = v.trim_end_matches('i').parse().unwrap_or(400);
    (weight, italic)
}

/// Parses the raw `metadata/fonts` response.
pub fn parse_catalog(raw: &str) -> CoreResult<Vec<GoogleFontEntry>> {
    let catalog: RawCatalog = serde_json::from_str(strip_xssi_prefix(raw))?;
    let axis_names: HashMap<String, String> = catalog
        .axis_registry
        .into_iter()
        .map(|a| (a.tag, a.display_name))
        .collect();

    let mut entries: Vec<GoogleFontEntry> = catalog
        .families
        .into_iter()
        .map(|f| {
            let mut variants: Vec<String> = f.fonts.into_keys().collect();
            variants.sort_by_key(|v| variant_sort_key(v));
            GoogleFontEntry {
                axes: f
                    .axes
                    .into_iter()
                    .map(|a| Axis {
                        name: axis_names
                            .get(&a.tag)
                            .cloned()
                            .unwrap_or_else(|| a.tag.clone()),
                        tag: a.tag,
                        min_value: a.min,
                        default_value: a.default_value,
                        max_value: a.max,
                    })
                    .collect(),
                family: f.family,
                category: f.category,
                variants,
                subsets: f.subsets.into_iter().filter(|s| s != "menu").collect(),
                designers: f.designers,
                popularity: f.popularity,
                trending: f.trending,
                date_added: f.date_added,
                last_modified: f.last_modified,
                primary_script: f.primary_script,
                is_noto: f.is_noto,
                is_installed: false,
                installed_elsewhere: false,
                in_library: false,
            }
        })
        .collect();
    entries.sort_by_key(|e| {
        if e.popularity == 0 {
            u32::MAX
        } else {
            e.popularity
        }
    });
    Ok(entries)
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(90)))
        .user_agent("FontMu/0.1")
        .build()
        .into()
}

fn network_err(e: impl std::fmt::Display) -> CoreError {
    CoreError::Network(e.to_string())
}

/// Keeps only characters safe for a folder name.
pub fn family_dir_name(family: &str) -> String {
    let cleaned: String = family
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
        .collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        "Untitled".to_string()
    } else {
        cleaned
    }
}

/// Which files to install for a family that ships both variable and static fonts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallFormat {
    /// Variable fonts when available — fewer files covering every weight.
    #[default]
    Variable,
    /// Individual static styles — best for apps without variable font support.
    Static,
}

/// Selects which manifest files to install. Google ships variable families with the
/// variable files at the top level and static instances in `static/`.
fn choose_font_files(refs: &[RawFileRef], format: InstallFormat) -> Vec<&RawFileRef> {
    let fonts: Vec<&RawFileRef> = refs
        .iter()
        .filter(|r| crate::scanner::is_supported_font_file(Path::new(&r.filename)))
        .collect();
    let (nested, top_level): (Vec<&RawFileRef>, Vec<&RawFileRef>) = fonts
        .iter()
        .copied()
        .partition(|r| r.filename.contains('/'));
    let (preferred, fallback) = match format {
        InstallFormat::Variable => (top_level, nested),
        InstallFormat::Static => (nested, top_level),
    };
    if preferred.is_empty() {
        fallback
    } else {
        preferred
    }
}

/// Catalog access with an on-disk cache.
#[derive(Debug, Clone)]
pub struct GoogleFontsClient {
    cache_dir: PathBuf,
}

impl GoogleFontsClient {
    pub fn new(cache_dir: impl Into<PathBuf>) -> Self {
        Self {
            cache_dir: cache_dir.into(),
        }
    }

    fn cache_path(&self) -> PathBuf {
        self.cache_dir.join(CACHE_FILE)
    }

    fn read_cache(&self) -> Option<(String, bool)> {
        let path = self.cache_path();
        let raw = fs::read_to_string(&path).ok()?;
        let fresh = fs::metadata(&path)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| SystemTime::now().duration_since(t).ok())
            .is_some_and(|age| age < CACHE_MAX_AGE);
        Some((raw, fresh))
    }

    /// The on-disk catalog regardless of age, without touching the network.
    /// Returns the entries and whether they are older than a day.
    pub fn cached_catalog(&self) -> Option<(Vec<GoogleFontEntry>, bool)> {
        let (raw, fresh) = self.read_cache()?;
        parse_catalog(&raw).ok().map(|entries| (entries, !fresh))
    }

    /// Returns the catalog, refreshing it from the network when stale or forced.
    pub fn catalog(&self, force_refresh: bool) -> CoreResult<Vec<GoogleFontEntry>> {
        let cached = self.read_cache();
        if let Some((raw, true)) = &cached {
            if !force_refresh {
                if let Ok(entries) = parse_catalog(raw) {
                    return Ok(entries);
                }
            }
        }

        match self.fetch_catalog() {
            Ok(raw) => {
                let entries = parse_catalog(&raw)?;
                let _ = fs::create_dir_all(&self.cache_dir);
                let _ = fs::write(self.cache_path(), &raw);
                Ok(entries)
            }
            Err(err) => match cached {
                // Offline: fall back to whatever we have.
                Some((raw, _)) => parse_catalog(&raw).or(Err(err)),
                None => Err(err),
            },
        }
    }

    fn fetch_catalog(&self) -> CoreResult<String> {
        agent()
            .get(METADATA_URL)
            .call()
            .map_err(network_err)?
            .body_mut()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_string()
            .map_err(network_err)
    }

    /// Downloads a family into `install_root/<Family>/` and returns the font file paths.
    /// Files are written to a staging folder first so a failed download never leaves a
    /// half-installed family behind.
    pub fn download_family(
        &self,
        family: &str,
        install_root: &Path,
        format: InstallFormat,
    ) -> CoreResult<Vec<PathBuf>> {
        let agent = agent();
        let raw = agent
            .get(DOWNLOAD_LIST_URL)
            .query("family", family)
            .call()
            .map_err(network_err)?
            .body_mut()
            .with_config()
            .limit(16 * 1024 * 1024)
            .read_to_string()
            .map_err(network_err)?;
        let list: RawDownloadList = serde_json::from_str(strip_xssi_prefix(&raw))?;

        let chosen = choose_font_files(&list.manifest.file_refs, format);
        if chosen.is_empty() {
            return Err(CoreError::NotFound(format!(
                "No downloadable font files for {family}"
            )));
        }

        let io = |path: &Path| {
            let path = path.to_path_buf();
            move |e| CoreError::Io { path, source: e }
        };
        let final_dir = install_root.join(family_dir_name(family));
        let staging = install_root.join(format!(".{}.partial", family_dir_name(family)));
        let _ = fs::remove_dir_all(&staging);
        fs::create_dir_all(&staging).map_err(io(&staging))?;

        let result = (|| -> CoreResult<Vec<PathBuf>> {
            let mut names = Vec::new();
            for file in chosen {
                // Never trust remote paths: keep only the final component.
                let Some(name) = Path::new(&file.filename).file_name() else {
                    continue;
                };
                let bytes = agent
                    .get(&file.url)
                    .call()
                    .map_err(network_err)?
                    .body_mut()
                    .with_config()
                    .limit(MAX_FONT_BYTES)
                    .read_to_vec()
                    .map_err(network_err)?;
                let target = staging.join(name);
                fs::write(&target, bytes).map_err(io(&target))?;
                names.push(name.to_owned());
            }
            for doc in &list.manifest.files {
                if let Some(name) = Path::new(&doc.filename).file_name() {
                    let _ = fs::write(staging.join(name), &doc.contents);
                }
            }

            if final_dir.exists() {
                fs::remove_dir_all(&final_dir).map_err(io(&final_dir))?;
            }
            fs::rename(&staging, &final_dir).map_err(io(&final_dir))?;
            Ok(names.into_iter().map(|n| final_dir.join(n)).collect())
        })();

        if result.is_err() {
            let _ = fs::remove_dir_all(&staging);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#")]}'
    {
      "axisRegistry": [{"tag": "wght", "displayName": "Weight"}],
      "familyMetadataList": [
        {"family": "Zeta", "category": "Serif", "subsets": ["menu", "latin"],
         "fonts": {"700": {}, "400i": {}, "400": {}}, "axes": [], "designers": ["A"],
         "popularity": 20},
        {"family": "Alpha Sans", "category": "Sans Serif", "subsets": ["menu", "latin", "cyrillic"],
         "fonts": {"400": {}}, "axes": [{"tag": "wght", "min": 100, "max": 900, "defaultValue": 400}],
         "designers": [], "popularity": 3, "isNoto": true}
      ]
    }"#;

    #[test]
    fn parses_catalog_with_xssi_prefix() {
        let entries = parse_catalog(SAMPLE).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].family, "Alpha Sans"); // sorted by popularity
        assert_eq!(entries[0].axes[0].name, "Weight");
        assert_eq!(entries[0].subsets, vec!["latin", "cyrillic"]);
        assert!(entries[0].is_noto);
        assert_eq!(entries[1].variants, vec!["400", "400i", "700"]);
    }

    #[test]
    fn prefers_variable_files() {
        let r = |f: &str| RawFileRef {
            filename: f.to_string(),
            url: String::new(),
        };
        let refs = vec![
            r("static/Inter-Bold.ttf"),
            r("Inter-VariableFont_opsz,wght.ttf"),
            r("README.txt"),
        ];
        let chosen = choose_font_files(&refs, InstallFormat::Variable);
        assert_eq!(chosen.len(), 1);
        assert_eq!(chosen[0].filename, "Inter-VariableFont_opsz,wght.ttf");
        let statics_first = choose_font_files(&refs, InstallFormat::Static);
        assert_eq!(statics_first.len(), 1);
        assert_eq!(statics_first[0].filename, "static/Inter-Bold.ttf");

        let statics = vec![r("static/A-Regular.ttf"), r("static/A-Bold.ttf")];
        assert_eq!(
            choose_font_files(&statics, InstallFormat::Variable).len(),
            2
        );
        let variable_only = vec![r("Foo-VariableFont_wght.ttf")];
        assert_eq!(
            choose_font_files(&variable_only, InstallFormat::Static).len(),
            1
        );
    }

    #[test]
    fn family_dir_names_are_safe() {
        assert_eq!(family_dir_name("Noto Sans JP"), "Noto Sans JP");
        assert_eq!(family_dir_name("../../etc"), "etc");
        assert_eq!(family_dir_name("///"), "Untitled");
    }
}
