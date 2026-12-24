//! Local SQLite persistence for the scan cache, collections, watched folders and
//! activation state (PRD §7).

use crate::error::{CoreError, CoreResult};
use crate::models::{Collection, Font, SmartCollection, SmartRule};
use crate::scanner::{FileStamp, ScannedFile, SCANNER_VERSION};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use uuid::Uuid;

const SCHEMA_VERSION: i64 = 4;

pub struct LibraryDb {
    conn: Connection,
}

impl LibraryDb {
    pub fn open(path: &Path) -> CoreResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| CoreError::Io {
                path: parent.to_path_buf(),
                source: e,
            })?;
        }
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> CoreResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> CoreResult<Self> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        let db = Self { conn };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> CoreResult<()> {
        let version: i64 = self
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version >= SCHEMA_VERSION {
            return Ok(());
        }
        if version < 1 {
            self.migrate_v1()?;
        }
        if version < 2 {
            self.conn.execute_batch(
                "
                BEGIN;
                CREATE TABLE IF NOT EXISTS smart_collections (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    match_all INTEGER NOT NULL DEFAULT 1,
                    rules_json TEXT NOT NULL,
                    sort_order INTEGER NOT NULL DEFAULT 0
                );
                PRAGMA user_version = 2;
                COMMIT;
                ",
            )?;
        }
        if version < 3 {
            // Security-scoped bookmark so a sandboxed build can reopen the folder after
            // relaunch (the sandbox only grants access to user-picked folders per session).
            let has_column = self
                .conn
                .prepare("SELECT 1 FROM pragma_table_info('watched_folders') WHERE name = 'bookmark'")?
                .exists([])?;
            if !has_column {
                self.conn
                    .execute_batch("ALTER TABLE watched_folders ADD COLUMN bookmark BLOB;")?;
            }
            self.conn.execute_batch("PRAGMA user_version = 3;")?;
        }
        if version < 4 {
            // Default smart collections. Seeded once (new installs and upgrades); from then on
            // they are ordinary rows the user can edit, rename or delete for good.
            self.conn.execute_batch("BEGIN;")?;
            let seeded = self
                .seed_default_smart_collections()
                .and_then(|_| Ok(self.conn.execute_batch("PRAGMA user_version = 4;")?));
            match seeded {
                Ok(()) => self.conn.execute_batch("COMMIT;")?,
                Err(e) => {
                    let _ = self.conn.execute_batch("ROLLBACK;");
                    return Err(e);
                }
            }
        }
        Ok(())
    }

    fn seed_default_smart_collections(&self) -> CoreResult<()> {
        use crate::models::{SmartField, SmartOp};
        let defaults = [
            ("Active", SmartField::Status, "active"),
            ("Inactive", SmartField::Status, "inactive"),
            ("Variable Fonts", SmartField::Kind, "variable"),
            ("Fixed Width", SmartField::Kind, "fixed_width"),
        ];
        for (name, field, value) in defaults {
            self.insert_smart_collection(&SmartCollection {
                id: Uuid::new_v4(),
                name: name.into(),
                match_all: true,
                rules: vec![SmartRule {
                    field,
                    op: SmartOp::Is,
                    value: value.into(),
                }],
            })?;
        }
        Ok(())
    }

    fn migrate_v1(&self) -> CoreResult<()> {
        self.conn.execute_batch(
            "
            BEGIN;
            -- Pre-release placeholder schema; never written to, safe to replace.
            DROP TABLE IF EXISTS collection_fonts;
            DROP TABLE IF EXISTS collections;
            DROP TABLE IF EXISTS fonts;

            CREATE TABLE IF NOT EXISTS font_files (
                path TEXT PRIMARY KEY,
                modified_ns INTEGER NOT NULL,
                size INTEGER NOT NULL,
                scanner_version INTEGER NOT NULL DEFAULT 0,
                fonts_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS collections (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                is_project INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            -- Font ids are stable (path + face), so membership survives rescans. No foreign
            -- key to fonts: a temporarily missing file must not drop its memberships.
            CREATE TABLE IF NOT EXISTS collection_fonts (
                collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
                font_id TEXT NOT NULL,
                position INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (collection_id, font_id)
            );

            CREATE TABLE IF NOT EXISTS watched_folders (
                path TEXT PRIMARY KEY,
                added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            );

            -- Only used on platforms that cannot report activation state themselves.
            CREATE TABLE IF NOT EXISTS activation_state (
                path TEXT PRIMARY KEY,
                is_active INTEGER NOT NULL
            );

            PRAGMA user_version = 1;
            COMMIT;
            ",
        )?;
        Ok(())
    }

    pub fn connection(&self) -> &Connection {
        &self.conn
    }

    // ---- Scan cache -------------------------------------------------------------------

    pub fn load_file_cache(&self) -> CoreResult<HashMap<PathBuf, ScannedFile>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, modified_ns, size, fonts_json FROM font_files WHERE scanner_version = ?1")?;
        let rows = stmt.query_map([SCANNER_VERSION], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        let mut cache = HashMap::new();
        for row in rows {
            let (path, modified_ns, size, json) = row?;
            // A record from an older format is simply re-parsed on the next scan.
            let Ok(fonts) = serde_json::from_str::<Vec<Font>>(&json) else {
                continue;
            };
            let path = PathBuf::from(path);
            cache.insert(
                path.clone(),
                ScannedFile {
                    path,
                    stamp: FileStamp {
                        modified_ns,
                        size: size as u64,
                    },
                    fonts,
                },
            );
        }
        Ok(cache)
    }

    /// Replaces the whole scan cache with the latest scan.
    pub fn replace_file_cache(&mut self, files: &[ScannedFile]) -> CoreResult<()> {
        let tx = self.conn.transaction()?;
        tx.execute("DELETE FROM font_files", [])?;
        {
            let mut stmt = tx.prepare(
                "INSERT INTO font_files (path, modified_ns, size, fonts_json, scanner_version) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for file in files {
                stmt.execute(params![
                    file.path.to_string_lossy(),
                    file.stamp.modified_ns,
                    file.stamp.size as i64,
                    serde_json::to_string(&file.fonts)?,
                    SCANNER_VERSION,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Inserts or updates cache entries without touching other files.
    pub fn upsert_files(&mut self, files: &[ScannedFile]) -> CoreResult<()> {
        let tx = self.conn.transaction()?;
        {
            let mut stmt = tx.prepare(
                "INSERT OR REPLACE INTO font_files (path, modified_ns, size, fonts_json, scanner_version) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for file in files {
                stmt.execute(params![
                    file.path.to_string_lossy(),
                    file.stamp.modified_ns,
                    file.stamp.size as i64,
                    serde_json::to_string(&file.fonts)?,
                    SCANNER_VERSION,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn remove_files_under(&self, dir: &Path) -> CoreResult<()> {
        let prefix = format!("{}/", dir.to_string_lossy().trim_end_matches('/'));
        self.conn.execute(
            "DELETE FROM font_files WHERE substr(path, 1, length(?1)) = ?1",
            params![prefix],
        )?;
        Ok(())
    }

    // ---- Collections ------------------------------------------------------------------

    pub fn collections(&self) -> CoreResult<Vec<Collection>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, is_project FROM collections ORDER BY sort_order, name COLLATE NOCASE",
        )?;
        let mut collections = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?
            .into_iter()
            .filter_map(|(id, name, is_project)| {
                Some(Collection {
                    id: Uuid::parse_str(&id).ok()?,
                    name,
                    font_ids: Vec::new(),
                    is_project,
                })
            })
            .collect::<Vec<_>>();

        let mut members = self.conn.prepare(
            "SELECT font_id FROM collection_fonts WHERE collection_id = ?1 ORDER BY position",
        )?;
        for collection in &mut collections {
            collection.font_ids = members
                .query_map([collection.id.to_string()], |r| r.get::<_, String>(0))?
                .filter_map(|id| id.ok().and_then(|id| Uuid::parse_str(&id).ok()))
                .collect();
        }
        Ok(collections)
    }

    pub fn insert_collection(&self, collection: &Collection) -> CoreResult<()> {
        let order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM collections",
            [],
            |r| r.get(0),
        )?;
        self.conn.execute(
            "INSERT INTO collections (id, name, is_project, sort_order) VALUES (?1, ?2, ?3, ?4)",
            params![collection.id.to_string(), collection.name, collection.is_project, order],
        )?;
        self.add_to_collection(collection.id, &collection.font_ids)
    }

    pub fn rename_collection(&self, id: Uuid, name: &str) -> CoreResult<()> {
        let changed = self.conn.execute(
            "UPDATE collections SET name = ?2 WHERE id = ?1",
            params![id.to_string(), name],
        )?;
        if changed == 0 {
            return Err(CoreError::NotFound(format!("Collection {id}")));
        }
        Ok(())
    }

    pub fn delete_collection(&self, id: Uuid) -> CoreResult<()> {
        self.conn
            .execute("DELETE FROM collections WHERE id = ?1", [id.to_string()])?;
        Ok(())
    }

    pub fn add_to_collection(&self, id: Uuid, font_ids: &[Uuid]) -> CoreResult<()> {
        let exists: Option<i64> = self
            .conn
            .query_row(
                "SELECT 1 FROM collections WHERE id = ?1",
                [id.to_string()],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(CoreError::NotFound(format!("Collection {id}")));
        }
        let mut position: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(position), 0) FROM collection_fonts WHERE collection_id = ?1",
            [id.to_string()],
            |r| r.get(0),
        )?;
        let mut stmt = self.conn.prepare(
            "INSERT OR IGNORE INTO collection_fonts (collection_id, font_id, position) VALUES (?1, ?2, ?3)",
        )?;
        for font_id in font_ids {
            position += 1;
            stmt.execute(params![id.to_string(), font_id.to_string(), position])?;
        }
        Ok(())
    }

    pub fn remove_from_collection(&self, id: Uuid, font_ids: &[Uuid]) -> CoreResult<()> {
        let mut stmt = self
            .conn
            .prepare("DELETE FROM collection_fonts WHERE collection_id = ?1 AND font_id = ?2")?;
        for font_id in font_ids {
            stmt.execute(params![id.to_string(), font_id.to_string()])?;
        }
        Ok(())
    }

    // ---- Smart collections --------------------------------------------------------------

    pub fn smart_collections(&self) -> CoreResult<Vec<SmartCollection>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, match_all, rules_json FROM smart_collections ORDER BY sort_order, name COLLATE NOCASE",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        Ok(rows
            .filter_map(Result::ok)
            .filter_map(|(id, name, match_all, rules)| {
                Some(SmartCollection {
                    id: Uuid::parse_str(&id).ok()?,
                    name,
                    match_all,
                    // Rules written by a newer version are skipped rather than failing.
                    rules: serde_json::from_str::<Vec<SmartRule>>(&rules).ok()?,
                })
            })
            .collect())
    }

    pub fn insert_smart_collection(&self, collection: &SmartCollection) -> CoreResult<()> {
        let order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM smart_collections",
            [],
            |r| r.get(0),
        )?;
        self.conn.execute(
            "INSERT INTO smart_collections (id, name, match_all, rules_json, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                collection.id.to_string(),
                collection.name,
                collection.match_all,
                serde_json::to_string(&collection.rules)?,
                order
            ],
        )?;
        Ok(())
    }

    pub fn update_smart_collection(&self, collection: &SmartCollection) -> CoreResult<()> {
        let changed = self.conn.execute(
            "UPDATE smart_collections SET name = ?2, match_all = ?3, rules_json = ?4 WHERE id = ?1",
            params![
                collection.id.to_string(),
                collection.name,
                collection.match_all,
                serde_json::to_string(&collection.rules)?
            ],
        )?;
        if changed == 0 {
            return Err(CoreError::NotFound(format!(
                "Smart collection {}",
                collection.id
            )));
        }
        Ok(())
    }

    pub fn delete_smart_collection(&self, id: Uuid) -> CoreResult<()> {
        self.conn.execute(
            "DELETE FROM smart_collections WHERE id = ?1",
            [id.to_string()],
        )?;
        Ok(())
    }

    // ---- Watched folders --------------------------------------------------------------

    pub fn watched_folders(&self) -> CoreResult<Vec<PathBuf>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path FROM watched_folders ORDER BY added_at, path")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        Ok(rows.filter_map(Result::ok).map(PathBuf::from).collect())
    }

    pub fn add_watched_folder(&self, path: &Path) -> CoreResult<()> {
        self.conn.execute(
            "INSERT OR IGNORE INTO watched_folders (path) VALUES (?1)",
            [path.to_string_lossy()],
        )?;
        Ok(())
    }

    /// Watched folders with their saved security-scoped bookmark, if any.
    pub fn watched_folder_bookmarks(&self) -> CoreResult<Vec<(PathBuf, Option<Vec<u8>>)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, bookmark FROM watched_folders ORDER BY added_at, path")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<Vec<u8>>>(1)?))
        })?;
        Ok(rows
            .filter_map(Result::ok)
            .map(|(p, b)| (PathBuf::from(p), b))
            .collect())
    }

    pub fn set_watched_folder_bookmark(&self, path: &Path, bookmark: &[u8]) -> CoreResult<()> {
        self.conn.execute(
            "UPDATE watched_folders SET bookmark = ?2 WHERE path = ?1",
            rusqlite::params![path.to_string_lossy(), bookmark],
        )?;
        Ok(())
    }

    pub fn remove_watched_folder(&self, path: &Path) -> CoreResult<()> {
        self.conn.execute(
            "DELETE FROM watched_folders WHERE path = ?1",
            [path.to_string_lossy()],
        )?;
        Ok(())
    }

    // ---- Activation state (fallback platforms) ----------------------------------------

    pub fn activation_states(&self) -> CoreResult<HashMap<PathBuf, bool>> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, is_active FROM activation_state")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))?;
        Ok(rows
            .filter_map(Result::ok)
            .map(|(p, a)| (PathBuf::from(p), a))
            .collect())
    }

    pub fn set_activation_state(&self, path: &Path, active: bool) -> CoreResult<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO activation_state (path, is_active) VALUES (?1, ?2)",
            params![path.to_string_lossy(), active],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_is_idempotent() {
        let db = LibraryDb::open_in_memory().unwrap();
        db.migrate().unwrap();
    }

    #[test]
    fn collections_round_trip() {
        let db = LibraryDb::open_in_memory().unwrap();
        let mut c = Collection::new_manual("Web");
        let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
        c.font_ids = vec![a];
        db.insert_collection(&c).unwrap();
        db.add_to_collection(c.id, &[a, b]).unwrap(); // `a` is deduplicated
        db.rename_collection(c.id, "Web Projects").unwrap();

        let loaded = db.collections().unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].name, "Web Projects");
        assert_eq!(loaded[0].font_ids, vec![a, b]);

        db.remove_from_collection(c.id, &[a]).unwrap();
        assert_eq!(db.collections().unwrap()[0].font_ids, vec![b]);

        db.delete_collection(c.id).unwrap();
        assert!(db.collections().unwrap().is_empty());
        let orphans: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM collection_fonts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(orphans, 0);
    }

    #[test]
    fn smart_collections_round_trip() {
        use crate::models::{SmartField, SmartOp};
        let db = LibraryDb::open_in_memory().unwrap();
        let defaults = db.smart_collections().unwrap();
        let mut sc = SmartCollection {
            id: Uuid::new_v4(),
            name: "Mono".into(),
            match_all: true,
            rules: vec![SmartRule {
                field: SmartField::Kind,
                op: SmartOp::Is,
                value: "fixed_width".into(),
            }],
        };
        db.insert_smart_collection(&sc).unwrap();
        sc.name = "Code".into();
        sc.match_all = false;
        sc.rules.push(SmartRule {
            field: SmartField::Weight,
            op: SmartOp::GreaterThan,
            value: "500".into(),
        });
        db.update_smart_collection(&sc).unwrap();
        let mut expected = defaults.clone();
        expected.push(sc.clone());
        assert_eq!(db.smart_collections().unwrap(), expected);
        db.delete_smart_collection(sc.id).unwrap();
        assert_eq!(db.smart_collections().unwrap(), defaults);
        assert!(db.update_smart_collection(&sc).is_err());
    }

    #[test]
    fn migrates_v1_database_in_place() {
        let db = LibraryDb::open_in_memory().unwrap();
        db.conn
            .execute_batch("DROP TABLE smart_collections; PRAGMA user_version = 1;")
            .unwrap();
        db.insert_collection(&Collection::new_manual("Kept")).unwrap();
        db.migrate().unwrap();
        assert_eq!(db.collections().unwrap().len(), 1);
        assert_eq!(db.smart_collections().unwrap().len(), 4);
    }

    #[test]
    fn default_smart_collections_are_seeded_once() {
        let db = LibraryDb::open_in_memory().unwrap();
        let names: Vec<String> = db.smart_collections().unwrap().into_iter().map(|c| c.name).collect();
        assert_eq!(names, ["Active", "Inactive", "Variable Fonts", "Fixed Width"]);

        // Deleting one is permanent: reopening (re-running migrate) must not bring it back.
        let first = db.smart_collections().unwrap()[0].id;
        db.delete_smart_collection(first).unwrap();
        db.migrate().unwrap();
        assert_eq!(db.smart_collections().unwrap().len(), 3);
    }

    #[test]
    fn missing_collection_is_reported() {
        let db = LibraryDb::open_in_memory().unwrap();
        assert!(db.add_to_collection(Uuid::new_v4(), &[]).is_err());
        assert!(db.rename_collection(Uuid::new_v4(), "x").is_err());
    }

    #[test]
    fn file_cache_round_trip_and_prefix_removal() {
        let mut db = LibraryDb::open_in_memory().unwrap();
        let file = |p: &str| ScannedFile {
            path: PathBuf::from(p),
            stamp: FileStamp {
                modified_ns: 42,
                size: 7,
            },
            fonts: Vec::new(),
        };
        db.replace_file_cache(&[file("/a/x.ttf"), file("/ab/y.ttf")])
            .unwrap();
        db.remove_files_under(Path::new("/a")).unwrap();
        let cache = db.load_file_cache().unwrap();
        assert_eq!(cache.len(), 1);
        assert!(cache.contains_key(Path::new("/ab/y.ttf")));
        assert_eq!(cache[Path::new("/ab/y.ttf")].stamp.modified_ns, 42);
    }

    #[test]
    fn watched_folders_and_activation_state() {
        let db = LibraryDb::open_in_memory().unwrap();
        db.add_watched_folder(Path::new("/fonts")).unwrap();
        db.add_watched_folder(Path::new("/fonts")).unwrap();
        assert_eq!(db.watched_folders().unwrap(), vec![PathBuf::from("/fonts")]);
        db.set_watched_folder_bookmark(Path::new("/fonts"), b"bm").unwrap();
        assert_eq!(
            db.watched_folder_bookmarks().unwrap(),
            vec![(PathBuf::from("/fonts"), Some(b"bm".to_vec()))]
        );
        db.remove_watched_folder(Path::new("/fonts")).unwrap();
        assert!(db.watched_folders().unwrap().is_empty());

        db.set_activation_state(Path::new("/f.ttf"), false).unwrap();
        assert!(!db.activation_states().unwrap()[Path::new("/f.ttf")]);
    }
}
