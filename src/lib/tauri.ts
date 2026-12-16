import { invoke } from "@tauri-apps/api/core";
import type {
  ActivationReport,
  Collection,
  GoogleFontEntry,
  InstallResult,
  LibrarySnapshot,
  SmartCollection,
  SmartRule,
} from "../types/font";

export const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const emptySnapshot: LibrarySnapshot = {
  fonts: [],
  collections: [],
  smart_collections: [],
  watched_folders: [],
  summary: {
    total_fonts: 0,
    total_families: 0,
    active_fonts: 0,
    inactive_fonts: 0,
    variable_fonts: 0,
    estimated_memory_saved_mb: 0,
  },
};

/** Cached library, returned instantly without scanning. */
export async function loadLibrary(): Promise<LibrarySnapshot> {
  if (!isTauri()) return emptySnapshot;
  return invoke("load_library");
}

/** Incremental rescan of every font location. */
export async function rescanLibrary(): Promise<LibrarySnapshot> {
  if (!isTauri()) return emptySnapshot;
  return invoke("rescan_library");
}

export async function setFontsActive(
  fontIds: string[],
  active: boolean,
): Promise<ActivationReport> {
  return invoke("set_fonts_active", { fontIds, active });
}

export async function readFontFace(fontId: string): Promise<ArrayBuffer> {
  return invoke("read_font_face", { fontId });
}

export async function createCollection(
  name: string,
  fontIds: string[] = [],
): Promise<Collection> {
  return invoke("create_collection", { name, fontIds });
}

export async function renameCollection(
  id: string,
  name: string,
): Promise<Collection[]> {
  return invoke("rename_collection", { id, name });
}

export async function deleteCollection(id: string): Promise<Collection[]> {
  return invoke("delete_collection", { id });
}

export async function addFontsToCollection(
  id: string,
  fontIds: string[],
): Promise<Collection[]> {
  return invoke("add_fonts_to_collection", { id, fontIds });
}

export async function removeFontsFromCollection(
  id: string,
  fontIds: string[],
): Promise<Collection[]> {
  return invoke("remove_fonts_from_collection", { id, fontIds });
}

export async function createSmartCollection(
  name: string,
  matchAll: boolean,
  rules: SmartRule[],
): Promise<SmartCollection> {
  return invoke("create_smart_collection", { name, matchAll, rules });
}

export async function updateSmartCollection(
  collection: SmartCollection,
): Promise<SmartCollection[]> {
  return invoke("update_smart_collection", { collection });
}

export async function deleteSmartCollection(id: string): Promise<SmartCollection[]> {
  return invoke("delete_smart_collection", { id });
}

export async function addWatchedFolder(path: string): Promise<LibrarySnapshot> {
  return invoke("add_watched_folder", { path });
}

export async function removeWatchedFolder(
  path: string,
): Promise<LibrarySnapshot> {
  return invoke("remove_watched_folder", { path });
}

export interface GoogleCatalog {
  entries: GoogleFontEntry[];
  is_stale: boolean;
}

/**
 * Google Fonts catalog. `cachedOnly` never touches the network (instant, may be stale
 * or empty); otherwise the catalog is downloaded when the cache is older than a day.
 */
export async function getGoogleFonts(
  options: { forceRefresh?: boolean; cachedOnly?: boolean } = {},
): Promise<GoogleCatalog> {
  if (!isTauri()) return { entries: [], is_stale: false };
  return invoke("get_google_fonts", {
    forceRefresh: options.forceRefresh ?? false,
    cachedOnly: options.cachedOnly ?? false,
  });
}

export async function installGoogleFont(
  family: string,
  format: "variable" | "static" = "variable",
): Promise<InstallResult> {
  return invoke("install_google_font", { family, format });
}

export async function uninstallGoogleFont(
  family: string,
): Promise<LibrarySnapshot> {
  return invoke("uninstall_google_font", { family });
}

// ---- Windows & cross-window events ------------------------------------------------------

/** Emitted by any window that changed the library (folders, rescans). */
export const LIBRARY_CHANGED = "fontmu://library-changed";
/** Emitted after the Google Fonts catalog was refreshed. */
export const CATALOG_CHANGED = "fontmu://catalog-changed";
/** Emitted by the app menu's "Settings…" item. */
export const OPEN_SETTINGS = "fontmu://open-settings";

export async function notifyLibraryChanged(snapshot: LibrarySnapshot): Promise<void> {
  if (!isTauri()) return;
  const { emit } = await import("@tauri-apps/api/event");
  await emit(LIBRARY_CHANGED, snapshot);
}

/** Opens the Settings window, or focuses it if it is already open. */
export async function openSettingsWindow(): Promise<void> {
  if (!isTauri()) return;
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const existing = await WebviewWindow.getByLabel("settings");
  if (existing) {
    await existing.setFocus();
    return;
  }
  new WebviewWindow("settings", {
    url: "index.html?window=settings",
    title: "General",
    width: 640,
    height: 560,
    resizable: false,
    minimizable: false,
    maximizable: false,
    center: true,
    focus: true,
  });
}
