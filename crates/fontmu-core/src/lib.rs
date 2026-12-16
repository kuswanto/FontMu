//! `fontmu-core` — Shared open-source core engine for FontMu and FontMu Pro.
//!
//! Responsibilities:
//! - Local font directory scanning and metadata extraction (`scanner`)
//! - Platform-native font activation & deactivation (`activation`)
//! - Font & collection data models (`models`)
//! - Manual collection management (`collections`)
//! - Google Fonts catalog browsing & installation (`google_fonts`)
//! - Local SQLite persistence (`db`)
//! - A high-level `Library` service tying these together (`library`)

pub mod activation;
pub mod bookmarks;
pub mod collections;
pub mod db;
pub mod error;
pub mod google_fonts;
pub mod library;
pub mod models;
pub mod scanner;

pub use error::{CoreError, CoreResult};
pub use library::{ActivationReport, Library};
pub use models::{
    Axis, Collection, Font, FontSource, LibrarySnapshot, LibrarySummary, SmartCollection,
    SmartField, SmartOp, SmartRule,
};
