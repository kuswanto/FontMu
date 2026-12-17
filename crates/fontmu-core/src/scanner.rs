//! Font discovery and metadata extraction (PRD §6.1).
//!
//! - Walks font folders without following symlinked directories into loops.
//! - Parses every face of `.ttc`/`.otc` collections.
//! - Memory-maps files so only the tables we need are paged in.
//! - Reuses cached metadata for files whose size and modification time are unchanged.
//! - Parses in parallel across all CPU cores.

use crate::activation::is_system_protected_path;
use crate::error::{CoreError, CoreResult};
use crate::models::{Axis, Font, FontSource};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

/// Supported font extensions (PRD §6.1).
pub const SUPPORTED_EXTENSIONS: &[&str] = &["ttf", "otf", "ttc", "otc", "woff", "woff2", "dfont"];

const MAX_LICENSE_CHARS: usize = 400;

/// Bump whenever extracted metadata changes so cached scan results are re-parsed.
pub const SCANNER_VERSION: i64 = 5;

/// Returns default font scan roots for the current OS.
pub fn default_font_directories() -> Vec<(PathBuf, FontSource)> {
    let mut dirs = Vec::new();

    if let Some(home) = user_home_dir() {
        dirs.push((home.join("Library/Fonts"), FontSource::Local));
    }

    #[cfg(target_os = "macos")]
    {
        dirs.push((PathBuf::from("/Library/Fonts"), FontSource::Local));
        dirs.push((PathBuf::from("/System/Library/Fonts"), FontSource::System));
    }

    dirs
}

/// The user's real home folder. Inside the App Sandbox `$HOME` points at the app's
/// container, so it is read from the password database instead, with `$HOME` as fallback.
pub fn user_home_dir() -> Option<PathBuf> {
    #[cfg(unix)]
    {
        use std::ffi::CStr;
        use std::os::unix::ffi::OsStrExt;
        let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
        let mut buf = vec![0 as libc::c_char; 4096];
        let mut result: *mut libc::passwd = std::ptr::null_mut();
        let rc = unsafe {
            libc::getpwuid_r(
                libc::getuid(),
                &mut pwd,
                buf.as_mut_ptr(),
                buf.len(),
                &mut result,
            )
        };
        if rc == 0 && !result.is_null() && !pwd.pw_dir.is_null() {
            let dir = unsafe { CStr::from_ptr(pwd.pw_dir) };
            if !dir.to_bytes().is_empty() {
                return Some(PathBuf::from(std::ffi::OsStr::from_bytes(dir.to_bytes())));
            }
        }
    }
    std::env::var_os("HOME").map(PathBuf::from)
}

/// File identity used to decide whether cached metadata is still valid.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FileStamp {
    pub modified_ns: i64,
    pub size: u64,
}

impl FileStamp {
    pub fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        let modified_ns = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_nanos() as i64)
            .unwrap_or(0);
        Some(Self {
            modified_ns,
            size: meta.len(),
        })
    }
}

/// Cached scan output for one font file.
#[derive(Debug, Clone)]
pub struct ScannedFile {
    pub path: PathBuf,
    pub stamp: FileStamp,
    pub fonts: Vec<Font>,
}

/// What to scan: folders to walk plus individual files (e.g. fonts other apps registered).
#[derive(Debug, Clone, Default)]
pub struct ScanPlan {
    pub roots: Vec<(PathBuf, FontSource)>,
    pub extra_files: Vec<PathBuf>,
    /// Folders where FontMu editions install Google Fonts; files inside are tagged
    /// `GoogleFonts`.
    pub google_fonts_dirs: Vec<PathBuf>,
}

#[derive(Debug, Default)]
pub struct ScanOutput {
    pub files: Vec<ScannedFile>,
    pub reused: usize,
    pub parsed: usize,
}

impl ScanPlan {
    /// Lists every supported font file in the plan with its source, deduplicated.
    pub fn discover(&self) -> Vec<(PathBuf, FontSource)> {
        let mut seen_files = HashSet::new();
        let mut visited_dirs = HashSet::new();
        let mut out = Vec::new();

        for (root, source) in &self.roots {
            walk(root, *source, &mut visited_dirs, &mut seen_files, &mut out);
        }
        for file in &self.extra_files {
            if is_supported_font_file(file) && file.is_file() && seen_files.insert(file.clone()) {
                out.push((file.clone(), FontSource::Local));
            }
        }

        for (path, source) in &mut out {
            *source = self.classify(path, *source);
        }
        out
    }

    fn classify(&self, path: &Path, fallback: FontSource) -> FontSource {
        if self
            .google_fonts_dirs
            .iter()
            .any(|dir| path.starts_with(dir))
        {
            return FontSource::GoogleFonts;
        }
        if is_system_protected_path(path) {
            return FontSource::System;
        }
        fallback
    }

    /// Scans all discovered files, reusing `cache` entries whose stamp is unchanged.
    pub fn scan(&self, cache: &HashMap<PathBuf, ScannedFile>) -> ScanOutput {
        let files = self.discover();
        let mut output = ScanOutput::default();
        let mut to_parse = Vec::new();

        for (path, source) in files {
            let Some(stamp) = FileStamp::of(&path) else {
                continue;
            };
            match cache.get(&path) {
                Some(cached)
                    if cached.stamp == stamp
                        && cached_source(cached).is_none_or(|s| s == source) =>
                {
                    output.reused += 1;
                    output.files.push(cached.clone());
                }
                _ => to_parse.push((path, source, stamp)),
            }
        }

        output.parsed = to_parse.len();
        output.files.extend(parse_parallel(to_parse));
        output
    }
}

fn cached_source(file: &ScannedFile) -> Option<FontSource> {
    file.fonts.first().map(|f| f.source)
}

fn walk(
    dir: &Path,
    source: FontSource,
    visited: &mut HashSet<PathBuf>,
    seen_files: &mut HashSet<PathBuf>,
    out: &mut Vec<(PathBuf, FontSource)>,
) {
    // Canonicalize to break symlink cycles and avoid scanning aliased folders twice.
    let Ok(canonical) = fs::canonicalize(dir) else {
        return;
    };
    if !visited.insert(canonical) {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return; // Gracefully skip unreadable folders.
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let hidden = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with('.'));
        if hidden {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let is_dir = if file_type.is_symlink() {
            path.is_dir()
        } else {
            file_type.is_dir()
        };
        if is_dir {
            walk(&path, source, visited, seen_files, out);
        } else if is_supported_font_file(&path) && seen_files.insert(path.clone()) {
            out.push((path, source));
        }
    }
}

fn parse_parallel(jobs: Vec<(PathBuf, FontSource, FileStamp)>) -> Vec<ScannedFile> {
    if jobs.is_empty() {
        return Vec::new();
    }
    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(jobs.len());
    let next = AtomicUsize::new(0);
    let results = Mutex::new(Vec::with_capacity(jobs.len()));

    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some((path, source, stamp)) = jobs.get(i) else {
                    break;
                };
                // Unparseable files are recorded with no fonts so they are not retried
                // until they change on disk.
                let fonts = parse_font_file(path, *source).unwrap_or_default();
                results.lock().unwrap().push(ScannedFile {
                    path: path.clone(),
                    stamp: *stamp,
                    fonts,
                });
            });
        }
    });

    results.into_inner().unwrap()
}

/// Scans font directories and extracts OpenType/TrueType metadata via `ttf-parser`.
#[derive(Debug, Default)]
pub struct FontScanner {
    extra_directories: Vec<PathBuf>,
}

impl FontScanner {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_watched_folders(extra_directories: Vec<PathBuf>) -> Self {
        Self { extra_directories }
    }

    pub fn plan(&self) -> ScanPlan {
        let mut roots = default_font_directories();
        roots.extend(
            self.extra_directories
                .iter()
                .map(|d| (d.clone(), FontSource::Local)),
        );
        ScanPlan {
            roots,
            ..ScanPlan::default()
        }
    }

    /// Scans default system/user font folders plus any configured watched folders.
    pub fn scan_all(&self) -> CoreResult<Vec<Font>> {
        let mut fonts: Vec<Font> = self
            .plan()
            .scan(&HashMap::new())
            .files
            .into_iter()
            .flat_map(|f| f.fonts)
            .collect();
        sort_fonts(&mut fonts);
        Ok(fonts)
    }
}

pub fn sort_fonts(fonts: &mut [Font]) {
    fonts.sort_by(|a, b| {
        a.family
            .to_lowercase()
            .cmp(&b.family.to_lowercase())
            .then(a.width.cmp(&b.width))
            .then(a.weight.cmp(&b.weight))
            .then(a.is_italic.cmp(&b.is_italic))
            .then(a.style.cmp(&b.style))
    });
}

pub fn is_supported_font_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            SUPPORTED_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

/// Extracts metadata for every face in a font file.
pub fn parse_font_file(path: &Path, source: FontSource) -> CoreResult<Vec<Font>> {
    let io_err = |e| CoreError::Io {
        path: path.to_path_buf(),
        source: e,
    };
    let file = File::open(path).map_err(io_err)?;
    let file_size = file.metadata().map(|m| m.len()).unwrap_or(0);
    // SAFETY: the map is read-only and dropped before returning. Font files are not
    // expected to be truncated while scanning; if they are, parsing fails gracefully.
    let data = unsafe { memmap2::Mmap::map(&file) }.map_err(io_err)?;

    let face_count = ttf_parser::fonts_in_collection(&data).unwrap_or(1);
    let mut fonts = Vec::new();
    for index in 0..face_count {
        if let Ok(face) = ttf_parser::Face::parse(&data, index) {
            fonts.push(font_from_face(&face, path, index, source, file_size));
        }
    }

    if fonts.is_empty() {
        fonts = fallback_fonts(path, source, file_size);
    }
    if fonts.is_empty() {
        return Err(CoreError::FontParse {
            path: path.to_path_buf(),
            reason: "Unsupported or corrupt font file".to_string(),
        });
    }
    Ok(fonts)
}

/// Metadata for formats `ttf-parser` cannot read (WOFF/WOFF2/dfont).
fn fallback_fonts(path: &Path, source: FontSource, file_size: u64) -> Vec<Font> {
    #[cfg(target_os = "macos")]
    {
        let described = crate::activation::macos::describe_font_file(path);
        if !described.is_empty() {
            return described
                .into_iter()
                .enumerate()
                .map(|(i, d)| {
                    let mut font = base_font(path, i as u32, source, file_size);
                    font.full_name = d
                        .display_name
                        .unwrap_or_else(|| format!("{} {}", d.family, d.style));
                    font.weight = weight_from_style(&d.style);
                    font.is_italic = is_italic_style(&d.style);
                    font.family = d.family;
                    font.style = d.style;
                    font.postscript_name = d.postscript_name;
                    font
                })
                .collect();
        }
    }

    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ext == "woff" || ext == "woff2" {
        let mut font = base_font(path, 0, source, file_size);
        font.family = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Unknown Font")
            .to_string();
        font.full_name = font.family.clone();
        return vec![font];
    }
    Vec::new()
}

fn base_font(path: &Path, face_index: u32, source: FontSource, file_size: u64) -> Font {
    Font {
        id: Font::stable_id(path, face_index),
        path: path.to_path_buf(),
        face_index,
        family: String::new(),
        style: "Regular".to_string(),
        full_name: String::new(),
        postscript_name: None,
        version: None,
        designer: None,
        weight: 400,
        width: 5,
        is_italic: false,
        is_monospaced: false,
        glyph_count: 0,
        is_variable: false,
        axes: Vec::new(),
        scripts: vec!["latin".to_string()],
        sample_text: "Aa".to_string(),
        is_active: true,
        is_system_protected: is_system_protected_path(path),
        license: None,
        source,
        file_size,
    }
}

fn weight_from_style(style: &str) -> u16 {
    let s = style.to_ascii_lowercase().replace([' ', '-'], "");
    const TABLE: &[(&str, u16)] = &[
        ("extralight", 200),
        ("ultralight", 200),
        ("semibold", 600),
        ("demibold", 600),
        ("extrabold", 800),
        ("ultrabold", 800),
        ("thin", 100),
        ("hairline", 100),
        ("light", 300),
        ("medium", 500),
        ("bold", 700),
        ("black", 900),
        ("heavy", 900),
    ];
    TABLE
        .iter()
        .find(|(k, _)| s.contains(k))
        .map(|(_, w)| *w)
        .unwrap_or(400)
}

fn is_italic_style(style: &str) -> bool {
    let s = style.to_ascii_lowercase();
    s.contains("italic") || s.contains("oblique")
}

fn font_from_face(
    face: &ttf_parser::Face<'_>,
    path: &Path,
    index: u32,
    source: FontSource,
    file_size: u64,
) -> Font {
    use ttf_parser::name_id;

    let family = lookup_name(face, name_id::TYPOGRAPHIC_FAMILY)
        .or_else(|| lookup_name(face, name_id::FAMILY))
        .or_else(|| {
            path.file_stem()
                .and_then(|s| s.to_str())
                .map(ToOwned::to_owned)
        })
        .unwrap_or_else(|| "Unknown Family".to_string());

    let style = lookup_name(face, name_id::TYPOGRAPHIC_SUBFAMILY)
        .or_else(|| lookup_name(face, name_id::SUBFAMILY))
        .unwrap_or_else(|| "Regular".to_string());

    let full_name =
        lookup_name(face, name_id::FULL_NAME).unwrap_or_else(|| format!("{family} {style}"));

    let license = lookup_name(face, name_id::LICENSE).map(|l| {
        let l = l.trim();
        if l.chars().count() > MAX_LICENSE_CHARS {
            let cut: String = l.chars().take(MAX_LICENSE_CHARS).collect();
            format!("{cut}…")
        } else {
            l.to_string()
        }
    });

    let axes: Vec<Axis> = face
        .variation_axes()
        .into_iter()
        .filter(|axis| !axis.hidden)
        .map(|axis| Axis {
            tag: axis.tag.to_string(),
            name: lookup_name(face, axis.name_id).unwrap_or_else(|| axis.tag.to_string()),
            min_value: axis.min_value,
            default_value: axis.def_value,
            max_value: axis.max_value,
        })
        .collect();

    let scripts = detect_scripts(face);
    let sample_text = sample_text_for(face, &scripts);

    Font {
        family,
        style,
        full_name,
        postscript_name: lookup_name(face, name_id::POST_SCRIPT_NAME),
        version: lookup_name(face, name_id::VERSION),
        designer: lookup_name(face, name_id::DESIGNER),
        weight: face.weight().to_number(),
        width: face.width().to_number(),
        is_italic: face.is_italic() || face.is_oblique(),
        is_monospaced: face.is_monospaced(),
        glyph_count: face.number_of_glyphs(),
        is_variable: face.is_variable(),
        axes,
        scripts: scripts.iter().map(|s| s.to_string()).collect(),
        sample_text,
        license,
        ..base_font(path, index, source, file_size)
    }
}

/// Prefers English names: Unicode/Windows US English, then Macintosh English, then any.
fn lookup_name(face: &ttf_parser::Face<'_>, name_id: u16) -> Option<String> {
    let names = face.names();
    let candidates = || names.into_iter().filter(move |n| n.name_id == name_id);
    let windows_english = candidates()
        .filter(|n| n.is_unicode() && n.language() == ttf_parser::Language::English_UnitedStates)
        .find_map(|n| n.to_string());
    let mac_english = || {
        candidates()
            .filter(|n| n.platform_id == ttf_parser::PlatformId::Macintosh && n.language_id == 0)
            .find_map(|n| n.to_string())
    };
    windows_english
        .or_else(mac_english)
        .or_else(|| candidates().find_map(|n| n.to_string()))
        .map(|s| s.trim_matches(char::from(0)).trim().to_string())
        .filter(|s| !s.is_empty())
}

/// (script key, probe characters, tile sample, OpenType `dlng` tags)
const SCRIPTS: &[(&str, &[char], &str, &[&str])] = &[
    ("latin", &['A', 'a', 'z'], "Aa", &["Latn"]),
    ("greek", &['Α', 'ω'], "Αα", &["Grek"]),
    ("cyrillic", &['Д', 'я'], "Бб", &["Cyrl"]),
    ("arabic", &['ب', 'ع'], "ع", &["Arab"]),
    ("hebrew", &['א', 'ש'], "א", &["Hebr"]),
    ("devanagari", &['क', 'ह'], "क", &["Deva"]),
    ("bengali", &['ক', 'হ'], "ক", &["Beng"]),
    ("gurmukhi", &['ਕ', 'ਹ'], "ਕ", &["Guru"]),
    ("gujarati", &['ક', 'હ'], "ક", &["Gujr"]),
    ("oriya", &['କ'], "କ", &["Orya"]),
    ("tamil", &['க', 'ஹ'], "க", &["Taml"]),
    ("telugu", &['క', 'హ'], "క", &["Telu"]),
    ("kannada", &['ಕ', 'ಹ'], "ಕ", &["Knda"]),
    ("malayalam", &['ക', 'ഹ'], "ക", &["Mlym"]),
    ("sinhala", &['ක'], "ක", &["Sinh"]),
    ("thai", &['ก', 'ฮ'], "ก", &["Thai"]),
    ("lao", &['ກ'], "ກ", &["Laoo"]),
    ("khmer", &['ក'], "ក", &["Khmr"]),
    ("myanmar", &['က'], "က", &["Mymr"]),
    ("tibetan", &['ཀ'], "ཀ", &["Tibt"]),
    ("georgian", &['ა'], "ა", &["Geor"]),
    ("armenian", &['Ա', 'ա'], "Աա", &["Armn"]),
    ("ethiopic", &['አ'], "አ", &["Ethi"]),
    (
        "kana",
        &['あ', 'ア'],
        "あ",
        &["Jpan", "Hira", "Kana", "Hrkt"],
    ),
    ("hangul", &['한', '글'], "한", &["Kore", "Hang"]),
    ("han", &['漢', '字', '中'], "漢", &["Hani", "Hans", "Hant"]),
];

fn detect_scripts(face: &ttf_parser::Face<'_>) -> Vec<&'static str> {
    SCRIPTS
        .iter()
        .filter(|(_, probes, _, _)| probes.iter().all(|c| face.glyph_index(*c).is_some()))
        .map(|(key, ..)| *key)
        .collect()
}

fn sample_for_script(key: &str) -> Option<&'static str> {
    SCRIPTS.iter().find(|(k, ..)| *k == key).map(|s| s.2)
}

fn sample_text_for(face: &ttf_parser::Face<'_>, scripts: &[&str]) -> String {
    const WESTERN: &[&str] = &["latin", "greek", "cyrillic", "georgian", "armenian"];
    // 1. The designer-declared languages (`meta` table `dlng`) are the best signal.
    for tag in design_languages(face) {
        let script = SCRIPTS
            .iter()
            .find(|(_, _, _, tags)| tags.contains(&tag.as_str()));
        if let Some((key, ..)) = script {
            if scripts.contains(key) {
                // Pan-European fonts (e.g. PT Mono lists Cyrillic first) read best as "Aa".
                if WESTERN.contains(key) && scripts.contains(&"latin") {
                    return "Aa".to_string();
                }
                return sample_for_script(key).unwrap_or("Aa").to_string();
            }
        }
    }
    // 2. CJK fonts carry kana/hangul/han for compatibility; localized names reveal the
    //    market they were designed for (e.g. Apple SD Gothic Neo has Korean names).
    use ttf_parser::Language as L;
    let languages: Vec<L> = face.names().into_iter().map(|n| n.language()).collect();
    let has = |langs: &[L]| languages.iter().any(|l| langs.contains(l));
    if has(&[L::Korean_Korea]) && scripts.contains(&"hangul") {
        return "한".to_string();
    }
    if has(&[L::Japanese_Japan]) && scripts.contains(&"kana") {
        return "あ".to_string();
    }
    if has(&[
        L::Chinese_PeoplesRepublicOfChina,
        L::Chinese_Taiwan,
        L::Chinese_HongKongSAR,
        L::Chinese_Singapore,
        L::Chinese_MacaoSAR,
    ]) && scripts.contains(&"han")
    {
        return "漢".to_string();
    }
    if face.number_of_glyphs() > 5000 {
        for key in ["kana", "hangul", "han"] {
            if scripts.contains(&key) {
                return sample_for_script(key).unwrap_or("Aa").to_string();
            }
        }
    }
    // 3. Fonts dedicated to one non-Western script (e.g. Kohinoor Bangla) usually carry
    //    Latin as a companion; pan-script Western fonts (Arial) cover several.
    let others: Vec<&&str> = scripts.iter().filter(|s| !WESTERN.contains(s)).collect();
    if let [only] = others.as_slice() {
        if let Some(sample) = sample_for_script(only) {
            return sample.to_string();
        }
    }
    // 4. Latin, then any other detected script.
    if scripts.contains(&"latin") {
        return "Aa".to_string();
    }
    if let Some(sample) = scripts.first().and_then(|k| sample_for_script(k)) {
        return sample.to_string();
    }
    // 5. Symbol / pictographic / rare-script fonts: representative mapped characters.
    first_mapped_chars(face, 2).unwrap_or_else(|| "Aa".to_string())
}

/// Zero-width, combining and placeholder characters that render poorly on their own.
fn is_invisible_or_mark(c: char) -> bool {
    matches!(c as u32,
        0x0300..=0x036F | 0x0483..=0x0489 | 0x0591..=0x05BD | 0x0610..=0x061A
        | 0x064B..=0x065F | 0x0670 | 0x06D6..=0x06ED | 0x0900..=0x0903 | 0x093A..=0x094F
        | 0x0951..=0x0957 | 0x1AB0..=0x1AFF | 0x1CD0..=0x1CFF | 0x1DC0..=0x1DFF
        | 0x200B..=0x200F | 0x2028..=0x202E | 0x2060..=0x206F | 0x20D0..=0x20FF
        | 0x25CC | 0xFE00..=0xFE0F | 0xFE20..=0xFE2F | 0xFEFF)
        || c.is_whitespace()
        || c.is_control()
}

fn first_mapped_chars(face: &ttf_parser::Face<'_>, count: usize) -> Option<String> {
    let cmap = face.tables().cmap?;
    let mut codepoints = Vec::new();
    for subtable in cmap.subtables {
        subtable.codepoints(|cp| {
            if cp > 0x20 && !(0x7F..=0x9F).contains(&cp) {
                codepoints.push(cp);
            }
        });
        if !codepoints.is_empty() {
            break;
        }
    }
    codepoints.sort_unstable();
    codepoints.dedup();
    let chars: Vec<char> = codepoints
        .into_iter()
        .filter_map(char::from_u32)
        .filter(|c| !is_invisible_or_mark(*c))
        .collect();
    // Prefer letters of a non-Latin script, then any letters, then non-punctuation symbols.
    let pick = |pred: &dyn Fn(&char) -> bool| -> Option<String> {
        let text: String = chars
            .iter()
            .copied()
            .filter(|c| pred(c))
            .take(count)
            .collect();
        (!text.is_empty()).then_some(text)
    };
    pick(&|c| c.is_alphabetic() && (*c as u32) >= 0x0370)
        .or_else(|| pick(&|c| c.is_alphabetic()))
        .or_else(|| pick(&|c| !c.is_ascii_punctuation() && !c.is_ascii_digit()))
        .or_else(|| pick(&|_| true))
}

/// Parses the OpenType `meta` table's `dlng` (design languages) entry, e.g. `Jpan, Latn`.
fn design_languages(face: &ttf_parser::Face<'_>) -> Vec<String> {
    let Some(meta) = face.raw_face().table(ttf_parser::Tag::from_bytes(b"meta")) else {
        return Vec::new();
    };
    let read_u32 = |off: usize| -> Option<u32> {
        meta.get(off..off + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let Some(count) = read_u32(12) else {
        return Vec::new();
    };
    for i in 0..count.min(64) as usize {
        let rec = 16 + i * 12;
        let (Some(tag), Some(offset), Some(length)) =
            (read_u32(rec), read_u32(rec + 4), read_u32(rec + 8))
        else {
            break;
        };
        if &tag.to_be_bytes() != b"dlng" {
            continue;
        }
        let (start, end) = (offset as usize, offset as usize + length as usize);
        if let Some(bytes) = meta.get(start..end) {
            return String::from_utf8_lossy(bytes)
                .split(',')
                .map(|t| t.trim().split('-').next().unwrap_or("").to_string())
                .filter(|t| !t.is_empty())
                .collect();
        }
    }
    Vec::new()
}

/// Returns a standalone sfnt for one face. Collections (`.ttc`/`.otc`) are split so web
/// views — which only read the first face of a collection — can preview any face.
pub fn extract_face_bytes(path: &Path, face_index: u32) -> CoreResult<Vec<u8>> {
    let data = fs::read(path).map_err(|e| CoreError::Io {
        path: path.to_path_buf(),
        source: e,
    })?;
    if data.get(0..4) != Some(b"ttcf") {
        return Ok(data);
    }
    let parse_err = |reason: &str| CoreError::FontParse {
        path: path.to_path_buf(),
        reason: reason.to_string(),
    };
    let u32_at = |off: usize| -> Option<u32> {
        data.get(off..off + 4)
            .map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
    };
    let u16_at = |off: usize| -> Option<u16> {
        data.get(off..off + 2)
            .map(|b| u16::from_be_bytes([b[0], b[1]]))
    };

    let num_fonts = u32_at(8).ok_or_else(|| parse_err("truncated collection header"))?;
    if face_index >= num_fonts {
        return Err(parse_err("face index out of range"));
    }
    let face_offset = u32_at(12 + face_index as usize * 4)
        .ok_or_else(|| parse_err("truncated collection header"))? as usize;
    let num_tables = u16_at(face_offset + 4).ok_or_else(|| parse_err("truncated face"))? as usize;

    let header_len = 12 + num_tables * 16;
    let mut out = Vec::with_capacity(header_len);
    out.extend_from_slice(
        data.get(face_offset..face_offset + 12)
            .ok_or_else(|| parse_err("truncated face"))?,
    );
    out.resize(header_len, 0);

    let mut table_data: Vec<u8> = Vec::new();
    for i in 0..num_tables {
        let rec = face_offset + 12 + i * 16;
        let record = data
            .get(rec..rec + 16)
            .ok_or_else(|| parse_err("truncated table directory"))?;
        let offset = u32_at(rec + 8).unwrap_or(0) as usize;
        let length = u32_at(rec + 12).unwrap_or(0) as usize;
        let table = data
            .get(offset..offset + length)
            .ok_or_else(|| parse_err("table outside file"))?;

        let new_offset = (header_len + table_data.len()) as u32;
        let dst = 12 + i * 16;
        out[dst..dst + 8].copy_from_slice(&record[0..8]); // tag + checksum
        out[dst + 8..dst + 12].copy_from_slice(&new_offset.to_be_bytes());
        out[dst + 12..dst + 16].copy_from_slice(&(length as u32).to_be_bytes());

        table_data.extend_from_slice(table);
        while !table_data.len().is_multiple_of(4) {
            table_data.push(0);
        }
    }
    out.extend_from_slice(&table_data);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_ids_are_deterministic() {
        let p = Path::new("/Library/Fonts/Example.ttc");
        assert_eq!(Font::stable_id(p, 1), Font::stable_id(p, 1));
        assert_ne!(Font::stable_id(p, 0), Font::stable_id(p, 1));
    }

    #[test]
    fn weight_heuristics() {
        assert_eq!(weight_from_style("Bold Italic"), 700);
        assert_eq!(weight_from_style("SemiBold"), 600);
        assert_eq!(weight_from_style("ExtraLight"), 200);
        assert_eq!(weight_from_style("Regular"), 400);
        assert!(is_italic_style("Light Oblique"));
    }

    #[test]
    fn supported_extensions_are_case_insensitive() {
        assert!(is_supported_font_file(Path::new("a/B.TTF")));
        assert!(is_supported_font_file(Path::new("a/b.woff2")));
        assert!(!is_supported_font_file(Path::new("a/b.txt")));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_every_face_of_a_system_collection() {
        let path = Path::new("/System/Library/Fonts/Helvetica.ttc");
        if !path.exists() {
            return;
        }
        let fonts = parse_font_file(path, FontSource::System).unwrap();
        assert!(fonts.len() > 1, "expected multiple faces");
        assert!(fonts.iter().all(|f| f.family == "Helvetica"));
        assert!(fonts.iter().all(|f| f.is_system_protected));
        assert!(fonts.iter().any(|f| f.weight >= 700));
        assert_eq!(fonts[0].sample_text, "Aa");

        let face = extract_face_bytes(path, 1).unwrap();
        let parsed = ttf_parser::Face::parse(&face, 0).expect("extracted face parses");
        assert_eq!(
            lookup_name(&parsed, ttf_parser::name_id::POST_SCRIPT_NAME),
            fonts[1].postscript_name
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn detects_cjk_primary_script() {
        let path = Path::new("/System/Library/Fonts/Hiragino Sans GB.ttc");
        if !path.exists() {
            return;
        }
        let fonts = parse_font_file(path, FontSource::System).unwrap();
        assert!(fonts[0].scripts.iter().any(|s| s == "han"));
        assert_ne!(fonts[0].sample_text, "Aa");
    }

    #[test]
    fn symlink_loops_do_not_hang() {
        let root = std::env::temp_dir().join(format!("fontmu-loop-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("a")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&root, root.join("a/loop")).unwrap();
        let plan = ScanPlan {
            roots: vec![(root.clone(), FontSource::Local)],
            ..Default::default()
        };
        assert!(plan.discover().is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
