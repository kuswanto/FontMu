//! Manual collection operations (PRD §6.4 — Free tier).

use crate::models::Collection;
use uuid::Uuid;

impl Collection {
    /// Creates a new manual collection.
    pub fn new_manual(name: impl Into<String>) -> Self {
        Self {
            id: Uuid::new_v4(),
            name: name.into(),
            font_ids: Vec::new(),
            is_project: false,
        }
    }

    pub fn add_font(&mut self, font_id: Uuid) {
        if !self.font_ids.contains(&font_id) {
            self.font_ids.push(font_id);
        }
    }

    pub fn remove_font(&mut self, font_id: Uuid) {
        self.font_ids.retain(|id| *id != font_id);
    }
}
