//! High-level library service: scan cache, activation, collections, watched folders and
//! Google Fonts installs, backed by SQLite. Shared by FontMu and FontMu Pro.

use crate::activation::{default_activator, ActivationScope, FontActivator};
use crate::bookmarks;
use crate::db::LibraryDb;
use crate::error::{CoreError, CoreResult};
use crate::google_fonts::{family_dir_name, GoogleFontEntry, GoogleFontsClient};
use crate::models::{
    Collection, Font, FontSource, LibrarySnapshot, LibrarySummary, SmartCollection, SmartRule,
};
use crate::scanner::{
    default_font_directories, extract_face_bytes, is_supported_font_file, parse_font_file,
    sort_fonts, user_home_dir, FileStamp, ScanOutput, ScanPlan, ScannedFile,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

const DATABASE_FILE: &str = "library.sqlite";
const GOOGLE_FONTS_DIR: &str = "Google Fonts";

/// Data folders of FontMu's editions, relative to the user's home. The open-source app
/// (GitHub) and FontMu Pro from the web share one bundle ID and folder; FontMu Pro from the
/// Mac App Store is sandboxed, so its data lives in its container. Each recognises Google
/// Fonts the other installed.
const FONTMU_DATA_DIRS: [&str; 2] = [
    "Library/Application Support/com.wantoapp.fontmu.direct",
    "Library/Containers/com.wantoapp.fontmu/Data/Library/Application Support/com.wantoapp.fontmu",
];

/// Google Fonts folders of every FontMu edition except the one stored in `data_dir`.
fn other_google_fonts_dirs(data_dir: &Path) -> Vec<PathBuf> {
    let Some(home) = user_home_dir() else {
        return Vec::new();
    };
    FONTMU_DATA_DIRS
        .iter()
        .map(|dir| home.join(dir))
        .filter(|dir| dir != data_dir)
        .map(|dir| dir.join(GOOGLE_FONTS_DIR))
        .collect()
}

/// Result of a bulk activation change.
#[derive(Debug, Clone, Serialize)]
pub struct ActivationReport {
    /// Fonts whose activation state was refreshed (including other faces sharing a file).
    pub fonts: Vec<Font>,
    pub summary: LibrarySummary,
    /// Human-readable failures, one per font file.
    pub failures: Vec<String>,
}

pub struct Library {
    db: LibraryDb,
    activator: Box<dyn FontActivator>,
    data_dir: PathBuf,
    files: HashMap<PathBuf, ScannedFile>,
    fonts: Vec<Font>,
    /// Open security-scoped access to watched folders (needed in the App Sandbox).
    folder_access: HashMap<PathBuf, bookmarks::ScopedAccess>,
    /// Google Fonts folders of the other FontMu edition. They are never walked (the
    /// sandbox forbids it); their fonts arrive as fonts registered with macOS.
    other_google_dirs: Vec<PathBuf>,
}

impl Library {
    /// Opens (or creates) the library stored in `data_dir`. Fonts come from the scan cache
    /// so the UI can render immediately; call [`Library::rescan`] to refresh.
    pub fn open(data_dir: &Path) -> CoreResult<Self> {
        let db = LibraryDb::open(&data_dir.join(DATABASE_FILE))?;
        Self::with_parts(db, default_activator(), data_dir.to_path_buf())
    }

    pub fn with_parts(
        db: LibraryDb,
        activator: Box<dyn FontActivator>,
        data_dir: PathBuf,
    ) -> CoreResult<Self> {
        let files = db.load_file_cache()?;
        let other_google_dirs = other_google_fonts_dirs(&data_dir);
        let mut library = Self {
            db,
            activator,
            data_dir,
            files,
            fonts: Vec::new(),
            folder_access: HashMap::new(),
            other_google_dirs,
        };
        library.restore_folder_access()?;
        library.rebuild_fonts()?;
        Ok(library)
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn google_fonts_dir(&self) -> PathBuf {
        self.data_dir.join(GOOGLE_FONTS_DIR)
    }

    pub fn google_fonts_client(&self) -> GoogleFontsClient {
        GoogleFontsClient::new(&self.data_dir)
    }

    pub fn fonts(&self) -> &[Font] {
        &self.fonts
    }

    pub fn font(&self, id: Uuid) -> Option<&Font> {
        self.fonts.iter().find(|f| f.id == id)
    }

    pub fn summary(&self) -> LibrarySummary {
        LibrarySummary::from_fonts(&self.fonts)
    }

    pub fn snapshot(&self) -> CoreResult<LibrarySnapshot> {
        Ok(LibrarySnapshot {
            fonts: self.fonts.clone(),
            collections: self.db.collections()?,
            smart_collections: self.db.smart_collections()?,
            watched_folders: self.db.watched_folders()?,
            summary: self.summary(),
        })
    }

    // ---- Scanning -----------------------------------------------------------------------

    /// Builds the scan plan. Scanning itself ([`ScanPlan::scan`]) needs no access to the
    /// library, so callers can run it without holding a lock.
    pub fn scan_plan(&self) -> CoreResult<ScanPlan> {
        let mut roots = default_font_directories();
        let google_dir = self.google_fonts_dir();
        roots.push((google_dir.clone(), FontSource::GoogleFonts));
        roots.extend(
            self.db
                .watched_folders()?
                .into_iter()
                .map(|p| (p, FontSource::Local)),
        );

        // Fonts registered from elsewhere (other font managers, Adobe Fonts, on-demand
        // system fonts) so the library matches what apps actually see.
        let mut extra_files: Vec<PathBuf> = self
            .activator
            .available_font_paths()
            .unwrap_or_default()
            .into_iter()
            .filter(|p| !p.to_string_lossy().contains("/PrivateFrameworks/"))
            .collect();
        // Keep the other edition's Google Fonts listed while they are turned off (they
        // are no longer registered then), for as long as the files can still be read.
        extra_files.extend(
            self.files
                .keys()
                .filter(|p| self.is_other_edition_google_font(p))
                .cloned(),
        );

        let mut google_fonts_dirs = vec![google_dir];
        google_fonts_dirs.extend(self.other_google_dirs.iter().cloned());
        Ok(ScanPlan {
            roots,
            extra_files,
            google_fonts_dirs,
        })
    }

    pub fn scan_cache(&self) -> HashMap<PathBuf, ScannedFile> {
        self.files.clone()
    }

    pub fn apply_scan(&mut self, output: ScanOutput) -> CoreResult<()> {
        self.db.replace_file_cache(&output.files)?;
        self.files = output
            .files
            .into_iter()
            .map(|f| (f.path.clone(), f))
            .collect();
        self.rebuild_fonts()
    }

    /// Convenience: plan, scan and apply while holding `&mut self`.
    pub fn rescan(&mut self) -> CoreResult<()> {
        let output = self.scan_plan()?.scan(&self.files);
        self.apply_scan(output)
    }

    fn rebuild_fonts(&mut self) -> CoreResult<()> {
        let mut fonts: Vec<Font> = self
            .files
            .values()
            .flat_map(|f| f.fonts.iter().cloned())
            .collect();
        // Families starting with "." are private system UI fonts.
        fonts.retain(|f| !f.family.starts_with('.'));
        sort_fonts(&mut fonts);
        self.fonts = fonts;
        self.refresh_activation_state()?;
        if self.activator.available_font_paths().is_some() {
            // System files that macOS never exposes to apps (fallback/internal fonts) are
            // not part of the user's library — Font Book hides them too.
            self.fonts.retain(|f| f.is_active || !f.is_system_protected);
        }
        Ok(())
    }

    /// Reads activation state from the OS (or the database on platforms without support).
    fn refresh_activation_state(&mut self) -> CoreResult<()> {
        match self.activator.available_font_paths() {
            Some(available) => {
                for font in &mut self.fonts {
                    font.is_active = available.contains(&font.path);
                }
            }
            None => {
                let states = self.db.activation_states()?;
                for font in &mut self.fonts {
                    font.is_active = states.get(&font.path).copied().unwrap_or(true);
                }
            }
        }
        Ok(())
    }

    // ---- Activation ---------------------------------------------------------------------

    pub fn set_active(&mut self, font_ids: &[Uuid], active: bool) -> CoreResult<ActivationReport> {
        let wanted: HashSet<Uuid> = font_ids.iter().copied().collect();
        let mut paths: Vec<(PathBuf, String)> = Vec::new();
        let mut failures = Vec::new();
        let mut seen = HashSet::new();

        for font in self.fonts.iter().filter(|f| wanted.contains(&f.id)) {
            if !active && font.is_system_protected {
                failures.push(format!("{} is a protected system font", font.family));
                continue;
            }
            if font.is_active != active && seen.insert(font.path.clone()) {
                paths.push((font.path.clone(), font.family.clone()));
            }
        }

        let tracks_state = self.activator.available_font_paths().is_none();
        for (path, family) in &paths {
            let result = if active {
                self.activator.activate(path, ActivationScope::Persistent)
            } else {
                self.activator.deactivate(path, ActivationScope::Persistent)
            };
            match result {
                Ok(()) if tracks_state => self.db.set_activation_state(path, active)?,
                Ok(()) => {}
                Err(err) => failures.push(format!("{family}: {}", short_reason(&err))),
            }
        }

        self.refresh_activation_state()?;
        let touched: HashSet<&PathBuf> = paths.iter().map(|(p, _)| p).collect();
        let fonts = self
            .fonts
            .iter()
            .filter(|f| touched.contains(&f.path))
            .cloned()
            .collect();
        failures.dedup();
        Ok(ActivationReport {
            fonts,
            summary: self.summary(),
            failures,
        })
    }

    // ---- Collections --------------------------------------------------------------------

    pub fn collections(&self) -> CoreResult<Vec<Collection>> {
        self.db.collections()
    }

    pub fn create_collection(&self, name: &str, font_ids: &[Uuid]) -> CoreResult<Collection> {
        let mut collection = Collection::new_manual(clean_name(name)?);
        collection.font_ids = font_ids.to_vec();
        self.db.insert_collection(&collection)?;
        Ok(collection)
    }

    pub fn rename_collection(&self, id: Uuid, name: &str) -> CoreResult<()> {
        self.db.rename_collection(id, &clean_name(name)?)
    }

    pub fn delete_collection(&self, id: Uuid) -> CoreResult<()> {
        self.db.delete_collection(id)
    }

    pub fn add_to_collection(&self, id: Uuid, font_ids: &[Uuid]) -> CoreResult<()> {
        self.db.add_to_collection(id, font_ids)
    }

    pub fn remove_from_collection(&self, id: Uuid, font_ids: &[Uuid]) -> CoreResult<()> {
        self.db.remove_from_collection(id, font_ids)
    }

    // ---- Smart collections --------------------------------------------------------------

    pub fn smart_collections(&self) -> CoreResult<Vec<SmartCollection>> {
        self.db.smart_collections()
    }

    pub fn create_smart_collection(
        &self,
        name: &str,
        match_all: bool,
        rules: Vec<SmartRule>,
    ) -> CoreResult<SmartCollection> {
        let collection = SmartCollection {
            id: Uuid::new_v4(),
            name: clean_name(name)?,
            match_all,
            rules: clean_rules(rules)?,
        };
        self.db.insert_smart_collection(&collection)?;
        Ok(collection)
    }

    pub fn update_smart_collection(&self, collection: SmartCollection) -> CoreResult<()> {
        self.db.update_smart_collection(&SmartCollection {
            name: clean_name(&collection.name)?,
            rules: clean_rules(collection.rules)?,
            ..collection
        })
    }

    pub fn delete_smart_collection(&self, id: Uuid) -> CoreResult<()> {
        self.db.delete_smart_collection(id)
    }

    // ---- Watched folders ----------------------------------------------------------------

    pub fn add_watched_folder(&self, path: &Path) -> CoreResult<()> {
        if !path.is_dir() {
            return Err(CoreError::InvalidInput(format!(
                "{} is not a folder",
                path.display()
            )));
        }
        self.db.add_watched_folder(path)?;
        // The open panel granted access for this session; the bookmark keeps it after
        // relaunch in sandboxed builds.
        if let Some(bookmark) = bookmarks::create(path) {
            self.db.set_watched_folder_bookmark(path, &bookmark)?;
        }
        Ok(())
    }

    /// Reopens watched folders from their saved bookmarks. Folders without one (added
    /// before bookmarks existed, or on non-macOS platforms) are left as they are.
    fn restore_folder_access(&mut self) -> CoreResult<()> {
        for (path, bookmark) in self.db.watched_folder_bookmarks()? {
            let Some(bookmark) = bookmark else { continue };
            let Some(resolved) = bookmarks::resolve(&bookmark) else {
                continue;
            };
            if resolved.stale {
                if let Some(fresh) = bookmarks::create(&resolved.path) {
                    self.db.set_watched_folder_bookmark(&path, &fresh)?;
                }
            }
            self.folder_access.insert(path, resolved.access);
        }
        Ok(())
    }

    pub fn remove_watched_folder(&mut self, path: &Path) -> CoreResult<()> {
        self.db.remove_watched_folder(path)?;
        self.folder_access.remove(path);
        let covered_elsewhere = default_font_directories()
            .iter()
            .any(|(root, _)| path.starts_with(root));
        if !covered_elsewhere {
            self.db.remove_files_under(path)?;
            self.files.retain(|p, _| !p.starts_with(path));
            self.rebuild_fonts()?;
        }
        Ok(())
    }

    // ---- Font data ----------------------------------------------------------------------

    /// Standalone font bytes for previewing a single face in a web view. Only files that
    /// are part of the library can be read.
    pub fn font_face_bytes(&self, id: Uuid) -> CoreResult<Vec<u8>> {
        let font = self
            .font(id)
            .ok_or_else(|| CoreError::NotFound(format!("Font {id}")))?;
        extract_face_bytes(&font.path, font.face_index)
    }

    // ---- Google Fonts -------------------------------------------------------------------

    fn is_other_edition_google_font(&self, path: &Path) -> bool {
        self.other_google_dirs
            .iter()
            .any(|dir| path.starts_with(dir))
    }

    /// Marks catalog entries that are installed (by this or the other FontMu edition) or
    /// already present in the library.
    pub fn annotate_catalog(&self, entries: &mut [GoogleFontEntry]) {
        let mut installed_here = HashSet::new();
        let mut installed_elsewhere = HashSet::new();
        for f in self
            .fonts
            .iter()
            .filter(|f| f.source == FontSource::GoogleFonts)
        {
            let key = f.family.to_lowercase();
            if self.is_other_edition_google_font(&f.path) {
                installed_elsewhere.insert(key);
            } else {
                installed_here.insert(key);
            }
        }
        let google_dir = self.google_fonts_dir();
        let library: HashSet<String> = self.fonts.iter().map(|f| f.family.to_lowercase()).collect();
        for entry in entries {
            let key = entry.family.to_lowercase();
            let here = installed_here.contains(&key)
                || google_dir.join(family_dir_name(&entry.family)).is_dir();
            entry.installed_elsewhere = !here && installed_elsewhere.contains(&key);
            entry.is_installed = here || entry.installed_elsewhere;
            entry.in_library = library.contains(&key);
        }
    }

    /// Activates and indexes freshly downloaded font files.
    pub fn finish_google_install(&mut self, paths: &[PathBuf]) -> CoreResult<Vec<String>> {
        let mut failures = Vec::new();
        let mut scanned = Vec::new();
        for path in paths {
            if let Err(err) = self.activator.activate(path, ActivationScope::Persistent) {
                failures.push(short_reason(&err));
            }
            let Some(stamp) = FileStamp::of(path) else {
                continue;
            };
            let fonts = parse_font_file(path, FontSource::GoogleFonts).unwrap_or_default();
            scanned.push(ScannedFile {
                path: path.clone(),
                stamp,
                fonts,
            });
        }
        self.db.upsert_files(&scanned)?;
        for file in scanned {
            self.files.insert(file.path.clone(), file);
        }
        self.rebuild_fonts()?;
        Ok(failures)
    }

    /// Unregisters and deletes a family installed by this FontMu edition. A family the
    /// other edition installed lives in that app's folder, which this one may not delete
    /// from (App Sandbox), so it is turned off instead.
    pub fn uninstall_google_font(&mut self, family: &str) -> CoreResult<()> {
        let root = self.google_fonts_dir();
        let dir = root.join(family_dir_name(family));
        if !dir.is_dir() || dir.parent() != Some(root.as_path()) {
            return self.turn_off_other_edition_family(family);
        }
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if is_supported_font_file(&path) {
                    let _ = self.activator.unregister(&path);
                }
            }
        }
        fs::remove_dir_all(&dir).map_err(|e| CoreError::Io {
            path: dir.clone(),
            source: e,
        })?;
        self.db.remove_files_under(&dir)?;
        self.files.retain(|p, _| !p.starts_with(&dir));
        self.rebuild_fonts()
    }

    fn turn_off_other_edition_family(&mut self, family: &str) -> CoreResult<()> {
        let key = family.to_lowercase();
        let ids: Vec<Uuid> = self
            .fonts
            .iter()
            .filter(|f| {
                f.source == FontSource::GoogleFonts
                    && f.family.to_lowercase() == key
                    && self.is_other_edition_google_font(&f.path)
            })
            .map(|f| f.id)
            .collect();
        if ids.is_empty() {
            return Err(CoreError::NotFound(format!(
                "{family} was not installed by FontMu"
            )));
        }
        let report = self.set_active(&ids, false)?;
        match report.failures.first() {
            None => Ok(()),
            Some(reason) => Err(CoreError::Activation {
                path: self.google_fonts_dir(),
                reason: reason.clone(),
            }),
        }
    }
}

fn clean_name(name: &str) -> CoreResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(CoreError::InvalidInput(
            "Collection name cannot be empty".to_string(),
        ));
    }
    Ok(name.chars().take(120).collect())
}

fn clean_rules(rules: Vec<SmartRule>) -> CoreResult<Vec<SmartRule>> {
    if rules.is_empty() {
        return Err(CoreError::InvalidInput(
            "A smart collection needs at least one rule".to_string(),
        ));
    }
    Ok(rules
        .into_iter()
        .map(|r| SmartRule {
            value: r.value.trim().chars().take(200).collect(),
            ..r
        })
        .collect())
}

fn short_reason(err: &CoreError) -> String {
    match err {
        CoreError::Activation { reason, .. } => reason.clone(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activation::fallback::NoopActivator;

    fn font(path: &str, family: &str, protected: bool) -> Font {
        let path = PathBuf::from(path);
        Font {
            id: Font::stable_id(&path, 0),
            path,
            face_index: 0,
            family: family.to_string(),
            style: "Regular".to_string(),
            full_name: family.to_string(),
            postscript_name: None,
            version: None,
            designer: None,
            weight: 400,
            width: 5,
            is_italic: false,
            is_monospaced: false,
            glyph_count: 10,
            is_variable: false,
            axes: Vec::new(),
            scripts: vec!["latin".into()],
            sample_text: "Aa".into(),
            is_active: true,
            is_system_protected: protected,
            license: None,
            source: if protected {
                FontSource::System
            } else {
                FontSource::Local
            },
            file_size: 1,
        }
    }

    fn library_with(fonts: Vec<Font>) -> Library {
        let mut db = LibraryDb::open_in_memory().unwrap();
        let files: Vec<ScannedFile> = fonts
            .into_iter()
            .map(|f| ScannedFile {
                path: f.path.clone(),
                stamp: FileStamp {
                    modified_ns: 1,
                    size: 1,
                },
                fonts: vec![f],
            })
            .collect();
        db.replace_file_cache(&files).unwrap();
        Library::with_parts(db, Box::new(NoopActivator), std::env::temp_dir()).unwrap()
    }

    fn catalog_entry(family: &str) -> GoogleFontEntry {
        GoogleFontEntry {
            family: family.to_string(),
            category: "sans-serif".into(),
            variants: vec!["400".into()],
            axes: Vec::new(),
            subsets: vec!["latin".into()],
            designers: Vec::new(),
            popularity: 1,
            trending: 1,
            date_added: String::new(),
            last_modified: String::new(),
            primary_script: String::new(),
            is_noto: false,
            is_installed: false,
            installed_elsewhere: false,
            in_library: false,
        }
    }

    #[test]
    fn recognises_google_fonts_installed_by_the_other_edition() {
        let other_dir = PathBuf::from("/other-edition/Google Fonts");
        let own_dir = std::env::temp_dir().join(GOOGLE_FONTS_DIR);
        let mut mine = font(
            own_dir.join("Roboto/Roboto.ttf").to_str().unwrap(),
            "Roboto",
            false,
        );
        mine.source = FontSource::GoogleFonts;
        let mut theirs = font(
            "/other-edition/Google Fonts/Oswald/Oswald.ttf",
            "Oswald",
            false,
        );
        theirs.source = FontSource::GoogleFonts;
        let theirs_path = theirs.path.clone();
        let mut lib = library_with(vec![mine, theirs]);
        lib.other_google_dirs = vec![other_dir.clone()];

        // The other edition's folder is tagged as Google Fonts, and its known files stay
        // in the plan even when macOS no longer lists them (turned off).
        let plan = lib.scan_plan().unwrap();
        assert!(plan.google_fonts_dirs.contains(&other_dir));
        assert!(plan.extra_files.contains(&theirs_path));

        let mut entries = vec![
            catalog_entry("Roboto"),
            catalog_entry("Oswald"),
            catalog_entry("Lato"),
        ];
        lib.annotate_catalog(&mut entries);
        let flags: Vec<(bool, bool)> = entries
            .iter()
            .map(|e| (e.is_installed, e.installed_elsewhere))
            .collect();
        assert_eq!(flags, [(true, false), (true, true), (false, false)]);

        // Removing the other edition's family turns it off and keeps its files.
        lib.uninstall_google_font("oswald").unwrap();
        let oswald = lib.fonts().iter().find(|f| f.family == "Oswald").unwrap();
        assert!(!oswald.is_active);
        assert!(matches!(
            lib.uninstall_google_font("Lato"),
            Err(CoreError::NotFound(_))
        ));
    }

    #[test]
    fn other_edition_folders_exclude_own_data_dir() {
        let Some(home) = user_home_dir() else { return };
        let free = home.join("Library/Application Support/com.wantoapp.fontmu.direct");
        let pro = home.join(
            "Library/Containers/com.wantoapp.fontmu/Data/Library/Application Support/com.wantoapp.fontmu",
        );
        assert_eq!(other_google_fonts_dirs(&free), [pro.join(GOOGLE_FONTS_DIR)]);
        assert_eq!(other_google_fonts_dirs(&pro), [free.join(GOOGLE_FONTS_DIR)]);
    }

    #[test]
    fn activation_persists_and_protects_system_fonts() {
        let a = font("/u/A.ttf", "Alpha", false);
        let s = font("/System/Library/Fonts/S.ttf", "Sys", true);
        let (a_id, s_id) = (a.id, s.id);
        let mut lib = library_with(vec![a, s]);
        assert_eq!(lib.summary().active_fonts, 2);

        let report = lib.set_active(&[a_id, s_id], false).unwrap();
        assert_eq!(report.fonts.len(), 1);
        assert!(!report.fonts[0].is_active);
        assert_eq!(report.failures.len(), 1);
        assert_eq!(report.summary.inactive_fonts, 1);

        // State survives a reload from the same database.
        lib.rebuild_fonts().unwrap();
        assert!(!lib.font(a_id).unwrap().is_active);
        assert!(lib.font(s_id).unwrap().is_active);
    }

    #[test]
    fn collections_use_stable_ids() {
        let a = font("/u/A.ttf", "Alpha", false);
        let id = a.id;
        let lib = library_with(vec![a]);
        let c = lib.create_collection("  Brand  ", &[id]).unwrap();
        assert_eq!(c.name, "Brand");
        assert!(lib.create_collection("   ", &[]).is_err());
        assert_eq!(lib.collections().unwrap()[0].font_ids, vec![id]);
        assert_eq!(Font::stable_id(Path::new("/u/A.ttf"), 0), id);
    }

    #[test]
    fn smart_collections_are_validated() {
        use crate::models::{SmartField, SmartOp};
        let lib = library_with(vec![]);
        assert!(lib.create_smart_collection("Empty", true, vec![]).is_err());
        let rule = SmartRule {
            field: SmartField::Family,
            op: SmartOp::Contains,
            value: "  Sans ".into(),
        };
        let sc = lib
            .create_smart_collection(" Sans ", true, vec![rule])
            .unwrap();
        assert_eq!(sc.name, "Sans");
        assert_eq!(sc.rules[0].value, "Sans");
        // Appended after the four seeded defaults.
        let all = lib.snapshot().unwrap().smart_collections;
        assert_eq!(all.len(), 5);
        assert_eq!(all.last(), Some(&sc));
    }

    #[test]
    fn face_bytes_only_for_library_fonts() {
        let lib = library_with(vec![]);
        assert!(lib.font_face_bytes(Uuid::new_v4()).is_err());
    }
}
