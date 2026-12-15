use crate::activation::{ActivationScope, FontActivator};
use crate::error::CoreResult;
use std::path::Path;

/// Fallback activator for non-macOS targets prior to Windows DirectWrite support.
/// State is tracked by FontMu's database only.
#[derive(Debug, Default)]
pub struct NoopActivator;

impl FontActivator for NoopActivator {
    fn activate(&self, _font_path: &Path, _scope: ActivationScope) -> CoreResult<()> {
        Ok(())
    }

    fn deactivate(&self, _font_path: &Path, _scope: ActivationScope) -> CoreResult<()> {
        Ok(())
    }
}
