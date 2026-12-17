//! Tauri commands. Heavy work (scanning, network, file reads) runs on blocking threads so
//! the UI thread never stalls; the `Library` mutex is held only for short critical sections.

use fontmu_core::{
    google_fonts::GoogleFontEntry, ActivationReport, Collection, CoreError, Library,
    LibrarySnapshot, LibrarySummary, SmartCollection, SmartRule,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use tauri::{ipc::Response, AppHandle, Manager, State};
use uuid::Uuid;

pub struct AppState {
    pub library: Mutex<Library>,
    scanning: AtomicBool,
    /// Parsed Google Fonts catalog and whether it is older than a day.
    catalog: Mutex<Option<(Vec<GoogleFontEntry>, bool)>>,
}

impl AppState {
    pub fn new(library: Library) -> Self {
        Self {
            library: Mutex::new(library),
            scanning: AtomicBool::new(false),
            catalog: Mutex::new(None),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, Library>, String> {
        self.library
            .lock()
            .map_err(|_| "Library is unavailable after an internal error".to_string())
    }
}

type CmdResult<T> = Result<T, String>;

fn err(e: CoreError) -> String {
    e.to_string()
}

/// Runs `f` on a blocking thread with access to the app state.
async fn blocking<T, F>(app: AppHandle, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&AppState) -> CmdResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>()))
        .await
        .map_err(|e| e.to_string())?
}

fn rescan(state: &AppState) -> CmdResult<LibrarySnapshot> {
    if state.scanning.swap(true, Ordering::AcqRel) {
        // A scan is already running; return current data rather than scanning twice.
        return state.lock()?.snapshot().map_err(err);
    }
    let result = (|| {
        let (plan, cache) = {
            let library = state.lock()?;
            (library.scan_plan().map_err(err)?, library.scan_cache())
        };
        let output = plan.scan(&cache); // No lock held while parsing files.
        let mut library = state.lock()?;
        library.apply_scan(output).map_err(err)?;
        library.snapshot().map_err(err)
    })();
    state.scanning.store(false, Ordering::Release);
    result
}

// ---- Library ------------------------------------------------------------------------------

/// Returns the cached library instantly (no scan).
#[tauri::command]
pub async fn load_library(state: State<'_, AppState>) -> CmdResult<LibrarySnapshot> {
    state.lock()?.snapshot().map_err(err)
}

/// Incrementally rescans all font locations.
#[tauri::command]
pub async fn rescan_library(app: AppHandle) -> CmdResult<LibrarySnapshot> {
    blocking(app, rescan).await
}

#[tauri::command]
pub async fn get_library_summary(state: State<'_, AppState>) -> CmdResult<LibrarySummary> {
    Ok(state.lock()?.summary())
}

#[tauri::command]
pub async fn set_fonts_active(
    app: AppHandle,
    font_ids: Vec<Uuid>,
    active: bool,
) -> CmdResult<ActivationReport> {
    blocking(app, move |state| {
        state.lock()?.set_active(&font_ids, active).map_err(err)
    })
    .await
}

/// Standalone bytes for one face, used to preview inactive or collection fonts.
#[tauri::command]
pub async fn read_font_face(app: AppHandle, font_id: Uuid) -> CmdResult<Response> {
    blocking(app, move |state| {
        let (path, index) = {
            let library = state.lock()?;
            let font = library
                .font(font_id)
                .ok_or_else(|| format!("Font {font_id} not found"))?;
            (font.path.clone(), font.face_index)
        };
        fontmu_core::scanner::extract_face_bytes(&path, index)
            .map(Response::new)
            .map_err(err)
    })
    .await
}

// ---- Collections --------------------------------------------------------------------------

#[tauri::command]
pub async fn create_collection(
    state: State<'_, AppState>,
    name: String,
    font_ids: Option<Vec<Uuid>>,
) -> CmdResult<Collection> {
    state
        .lock()?
        .create_collection(&name, &font_ids.unwrap_or_default())
        .map_err(err)
}

#[tauri::command]
pub async fn rename_collection(
    state: State<'_, AppState>,
    id: Uuid,
    name: String,
) -> CmdResult<Vec<Collection>> {
    let library = state.lock()?;
    library.rename_collection(id, &name).map_err(err)?;
    library.collections().map_err(err)
}

#[tauri::command]
pub async fn delete_collection(state: State<'_, AppState>, id: Uuid) -> CmdResult<Vec<Collection>> {
    let library = state.lock()?;
    library.delete_collection(id).map_err(err)?;
    library.collections().map_err(err)
}

#[tauri::command]
pub async fn add_fonts_to_collection(
    state: State<'_, AppState>,
    id: Uuid,
    font_ids: Vec<Uuid>,
) -> CmdResult<Vec<Collection>> {
    let library = state.lock()?;
    library.add_to_collection(id, &font_ids).map_err(err)?;
    library.collections().map_err(err)
}

#[tauri::command]
pub async fn remove_fonts_from_collection(
    state: State<'_, AppState>,
    id: Uuid,
    font_ids: Vec<Uuid>,
) -> CmdResult<Vec<Collection>> {
    let library = state.lock()?;
    library.remove_from_collection(id, &font_ids).map_err(err)?;
    library.collections().map_err(err)
}

// ---- Smart collections -------------------------------------------------------------------

#[tauri::command]
pub async fn create_smart_collection(
    state: State<'_, AppState>,
    name: String,
    match_all: bool,
    rules: Vec<SmartRule>,
) -> CmdResult<SmartCollection> {
    state
        .lock()?
        .create_smart_collection(&name, match_all, rules)
        .map_err(err)
}

#[tauri::command]
pub async fn update_smart_collection(
    state: State<'_, AppState>,
    collection: SmartCollection,
) -> CmdResult<Vec<SmartCollection>> {
    let library = state.lock()?;
    library.update_smart_collection(collection).map_err(err)?;
    library.smart_collections().map_err(err)
}

#[tauri::command]
pub async fn delete_smart_collection(
    state: State<'_, AppState>,
    id: Uuid,
) -> CmdResult<Vec<SmartCollection>> {
    let library = state.lock()?;
    library.delete_smart_collection(id).map_err(err)?;
    library.smart_collections().map_err(err)
}

// ---- Watched folders ----------------------------------------------------------------------
//
// Watched folders are a FontMu Pro feature: the open-source app does not register these two
// commands. FontMu Pro exposes them as `pro_add_watched_folder` / `pro_remove_watched_folder`,
// which check the Pro unlock first and then call these.

#[tauri::command]
pub async fn add_watched_folder(app: AppHandle, path: PathBuf) -> CmdResult<LibrarySnapshot> {
    blocking(app, move |state| {
        state.lock()?.add_watched_folder(&path).map_err(err)?;
        rescan(state)
    })
    .await
}

#[tauri::command]
pub async fn remove_watched_folder(app: AppHandle, path: PathBuf) -> CmdResult<LibrarySnapshot> {
    blocking(app, move |state| {
        let mut library = state.lock()?;
        library.remove_watched_folder(&path).map_err(err)?;
        library.snapshot().map_err(err)
    })
    .await
}

// ---- Google Fonts -------------------------------------------------------------------------

#[derive(Serialize)]
pub struct GoogleCatalog {
    pub entries: Vec<GoogleFontEntry>,
    /// The entries come from a cache older than a day; refresh when convenient.
    pub is_stale: bool,
}

/// Returns the Google Fonts catalog.
/// - `cached_only`: never touches the network (used at startup); may be stale or empty.
/// - otherwise: uses the in-memory/disk cache when fresh, else downloads it.
#[tauri::command]
pub async fn get_google_fonts(
    app: AppHandle,
    force_refresh: Option<bool>,
    cached_only: Option<bool>,
) -> CmdResult<GoogleCatalog> {
    blocking(app, move |state| {
        let force = force_refresh.unwrap_or(false);
        let memory = state.catalog.lock().map_err(|e| e.to_string())?.clone();
        let client = state.lock()?.google_fonts_client();

        let (mut entries, is_stale) = if cached_only.unwrap_or(false) {
            match memory.or_else(|| client.cached_catalog()) {
                Some(found) => found,
                None => (Vec::new(), true),
            }
        } else {
            match memory {
                Some((entries, false)) if !force => (entries, false),
                _ => (client.catalog(force).map_err(err)?, false),
            }
        };
        if !entries.is_empty() {
            *state.catalog.lock().map_err(|e| e.to_string())? = Some((entries.clone(), is_stale));
        }
        state.lock()?.annotate_catalog(&mut entries);
        Ok(GoogleCatalog { entries, is_stale })
    })
    .await
}

#[derive(Serialize)]
pub struct InstallResult {
    pub snapshot: LibrarySnapshot,
    pub failures: Vec<String>,
}

#[tauri::command]
pub async fn install_google_font(
    app: AppHandle,
    family: String,
    format: Option<fontmu_core::google_fonts::InstallFormat>,
) -> CmdResult<InstallResult> {
    blocking(app, move |state| {
        let (client, dir) = {
            let library = state.lock()?;
            (library.google_fonts_client(), library.google_fonts_dir())
        };
        let paths = client
            .download_family(&family, &dir, format.unwrap_or_default())
            .map_err(err)?; // No lock held.
        let mut library = state.lock()?;
        let failures = library.finish_google_install(&paths).map_err(err)?;
        Ok(InstallResult {
            snapshot: library.snapshot().map_err(err)?,
            failures,
        })
    })
    .await
}

#[tauri::command]
pub async fn uninstall_google_font(app: AppHandle, family: String) -> CmdResult<LibrarySnapshot> {
    blocking(app, move |state| {
        let mut library = state.lock()?;
        library.uninstall_google_font(&family).map_err(err)?;
        library.snapshot().map_err(err)
    })
    .await
}
