//! Font activation & deactivation abstraction (PRD §6.2).
//!
//! On macOS this uses Core Text:
//! - `CTFontManagerEnableFontDescriptors` toggles fonts on and off. It works for
//!   auto-activated fonts (`~/Library/Fonts`, `/Library/Fonts`) and for fonts registered
//!   by other apps, without unregistering them.
//! - `CTFontManagerRegisterFontsForURL` registers fonts that live outside the standard
//!   font folders (watched folders, Google Fonts installed by FontMu).
//! - `CTFontManagerCopyAvailableFontURLs` is the source of truth for activation state.

use crate::error::CoreResult;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
pub mod macos;

pub mod fallback;

/// Scope of font registration in the host operating system.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ActivationScope {
    /// Persists across user sessions (`kCTFontManagerScopePersistent`).
    Persistent,
    /// Temporary activation until logout or session end (PRD P2).
    Session,
}

/// Platform interface for activating and deactivating fonts on demand.
pub trait FontActivator: Send + Sync {
    fn activate(&self, font_path: &Path, scope: ActivationScope) -> CoreResult<()>;
    fn deactivate(&self, font_path: &Path, scope: ActivationScope) -> CoreResult<()>;

    /// Removes any registration FontMu created for the file (used before deleting it).
    fn unregister(&self, _font_path: &Path) -> CoreResult<()> {
        Ok(())
    }

    /// Paths of every font file currently available to applications, or `None` when the
    /// platform cannot report it (callers then fall back to persisted state).
    fn available_font_paths(&self) -> Option<HashSet<PathBuf>> {
        None
    }

    fn activate_bulk(&self, paths: &[&Path], scope: ActivationScope) -> CoreResult<()> {
        for path in paths {
            self.activate(path, scope)?;
        }
        Ok(())
    }

    fn deactivate_bulk(&self, paths: &[&Path], scope: ActivationScope) -> CoreResult<()> {
        for path in paths {
            self.deactivate(path, scope)?;
        }
        Ok(())
    }
}

/// Returns `true` for fonts shipped with the OS, which must never be deactivated.
pub fn is_system_protected_path(path: &Path) -> bool {
    path.starts_with("/System/")
}

/// Returns the default activator for the current operating system.
pub fn default_activator() -> Box<dyn FontActivator> {
    #[cfg(target_os = "macos")]
    {
        Box::new(macos::CoreTextActivator::new())
    }
    #[cfg(not(target_os = "macos"))]
    {
        Box::new(fallback::NoopActivator)
    }
}

/// Estimates memory saved (in MB) given the count of deactivated fonts.
pub fn estimate_memory_saved_mb(inactive_font_count: usize) -> f32 {
    // Typical active font descriptor + glyph cache overhead averages ~0.45 MB across apps.
    (inactive_font_count as f32) * 0.45
}
