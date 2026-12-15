use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Origin of a font managed by FontMu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FontSource {
    /// User or computer-wide fonts (`~/Library/Fonts`, `/Library/Fonts`, watched folders,
    /// or fonts registered by other apps).
    Local,
    /// Read-only fonts shipped with the operating system.
    System,
    /// Fonts installed by FontMu from the Google Fonts catalog.
    GoogleFonts,
}

/// Variable font variation axis metadata (e.g. `wght`, `wdth`, `opsz`, `slnt`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Axis {
    pub tag: String,
    pub name: String,
    pub min_value: f32,
    pub default_value: f32,
    pub max_value: f32,
}

/// Core font metadata record (PRD §7 Data Model). One record per face; a `.ttc`
/// collection yields one record per contained face.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Font {
    /// Stable identifier derived from `path` + `face_index`, so collection membership
    /// survives rescans and restarts.
    pub id: Uuid,
    pub path: PathBuf,
    #[serde(default)]
    pub face_index: u32,
    pub family: String,
    pub style: String,
    #[serde(default)]
    pub full_name: String,
    #[serde(default)]
    pub postscript_name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub designer: Option<String>,
    pub weight: u16,
    #[serde(default = "default_width")]
    pub width: u16,
    #[serde(default)]
    pub is_italic: bool,
    #[serde(default)]
    pub is_monospaced: bool,
    pub glyph_count: u16,
    pub is_variable: bool,
    pub axes: Vec<Axis>,
    /// Writing systems covered by the font's character map (e.g. `latin`, `cyrillic`, `han`).
    #[serde(default)]
    pub scripts: Vec<String>,
    /// Short representative text for tiles (e.g. `Aa`, `漢`, `あ`).
    #[serde(default)]
    pub sample_text: String,
    pub is_active: bool,
    pub is_system_protected: bool,
    pub license: Option<String>,
    pub source: FontSource,
    #[serde(default)]
    pub file_size: u64,
}

fn default_width() -> u16 {
    5
}

impl Font {
    /// Deterministic id for a face inside a font file.
    pub fn stable_id(path: &Path, face_index: u32) -> Uuid {
        let key = format!("fontmu:{}#{}", path.display(), face_index);
        Uuid::new_v5(&Uuid::NAMESPACE_URL, key.as_bytes())
    }
}

/// User-defined font collection or project set (PRD §6.4 & §7).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Collection {
    pub id: Uuid,
    pub name: String,
    pub font_ids: Vec<Uuid>,
    pub is_project: bool,
}

/// Attribute a smart collection rule inspects.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SmartField {
    Family,
    Style,
    PostscriptName,
    Designer,
    License,
    Language,
    Source,
    Status,
    Kind,
    Format,
    Weight,
    GlyphCount,
}

/// Comparison a smart collection rule applies.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SmartOp {
    Contains,
    NotContains,
    Is,
    IsNot,
    BeginsWith,
    EndsWith,
    GreaterThan,
    LessThan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmartRule {
    pub field: SmartField,
    pub op: SmartOp,
    pub value: String,
}

/// A rule-based collection whose members are computed from font metadata (Font Book's
/// "Smart Collection"). Rules are evaluated by the UI against the live library.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmartCollection {
    pub id: Uuid,
    pub name: String,
    /// `true`: every rule must match; `false`: any rule may match.
    pub match_all: bool,
    pub rules: Vec<SmartRule>,
}

/// High-level metrics for library status & estimated memory savings (PRD §6.2).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct LibrarySummary {
    pub total_fonts: usize,
    pub total_families: usize,
    pub active_fonts: usize,
    pub inactive_fonts: usize,
    pub variable_fonts: usize,
    pub estimated_memory_saved_mb: f32,
}

impl LibrarySummary {
    pub fn from_fonts(fonts: &[Font]) -> Self {
        let total_fonts = fonts.len();
        let active_fonts = fonts.iter().filter(|f| f.is_active).count();
        let inactive_fonts = total_fonts - active_fonts;
        let mut families: Vec<&str> = fonts.iter().map(|f| f.family.as_str()).collect();
        families.sort_unstable();
        families.dedup();
        Self {
            total_fonts,
            total_families: families.len(),
            active_fonts,
            inactive_fonts,
            variable_fonts: fonts.iter().filter(|f| f.is_variable).count(),
            estimated_memory_saved_mb: crate::activation::estimate_memory_saved_mb(inactive_fonts),
        }
    }
}

/// Everything the UI needs to render the library in one round trip.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySnapshot {
    pub fonts: Vec<Font>,
    pub collections: Vec<Collection>,
    pub smart_collections: Vec<SmartCollection>,
    pub watched_folders: Vec<PathBuf>,
    pub summary: LibrarySummary,
}
