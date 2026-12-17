// Mirrors the Rust models in `crates/fontmu-core/src/models.rs` (serde snake_case).

export type FontSource = "local" | "system" | "google_fonts";

export interface Axis {
  tag: string;
  name: string;
  min_value: number;
  default_value: number;
  max_value: number;
}

export interface Font {
  id: string;
  path: string;
  face_index: number;
  family: string;
  style: string;
  full_name: string;
  postscript_name: string | null;
  version: string | null;
  designer: string | null;
  weight: number;
  width: number;
  is_italic: boolean;
  is_monospaced: boolean;
  glyph_count: number;
  is_variable: boolean;
  axes: Axis[];
  scripts: string[];
  sample_text: string;
  is_active: boolean;
  is_system_protected: boolean;
  license: string | null;
  source: FontSource;
  file_size: number;
}

export interface Collection {
  id: string;
  name: string;
  font_ids: string[];
  is_project: boolean;
}

export type SmartField =
  | "family"
  | "style"
  | "postscript_name"
  | "designer"
  | "license"
  | "language"
  | "source"
  | "status"
  | "kind"
  | "format"
  | "weight"
  | "glyph_count";

export type SmartOp =
  | "contains"
  | "not_contains"
  | "is"
  | "is_not"
  | "begins_with"
  | "ends_with"
  | "greater_than"
  | "less_than";

export interface SmartRule {
  field: SmartField;
  op: SmartOp;
  value: string;
}

export interface SmartCollection {
  id: string;
  name: string;
  match_all: boolean;
  rules: SmartRule[];
}

export interface LibrarySummary {
  total_fonts: number;
  total_families: number;
  active_fonts: number;
  inactive_fonts: number;
  variable_fonts: number;
  estimated_memory_saved_mb: number;
}

export interface LibrarySnapshot {
  fonts: Font[];
  collections: Collection[];
  smart_collections: SmartCollection[];
  watched_folders: string[];
  summary: LibrarySummary;
}

export interface ActivationReport {
  fonts: Font[];
  summary: LibrarySummary;
  failures: string[];
}

export interface InstallResult {
  snapshot: LibrarySnapshot;
  failures: string[];
}

export interface GoogleFontEntry {
  family: string;
  category: string;
  variants: string[];
  axes: Axis[];
  subsets: string[];
  designers: string[];
  popularity: number;
  trending: number;
  date_added: string;
  last_modified: string;
  primary_script: string;
  is_noto: boolean;
  is_installed: boolean;
  /** Installed only by the other FontMu app (free or App Store), so it can be turned off
   *  here but not deleted. */
  installed_elsewhere: boolean;
  in_library: boolean;
}
