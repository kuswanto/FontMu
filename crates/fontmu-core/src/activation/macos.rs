//! macOS Core Text bindings for activation, state detection and metadata fallback.

use crate::activation::{is_system_protected_path, ActivationScope, FontActivator};
use crate::error::{CoreError, CoreResult};
use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::error::{CFError, CFErrorRef};
use core_foundation::string::{CFString, CFStringRef};
use core_foundation::url::{CFURLRef, CFURL};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const SCOPE_PERSISTENT: u32 = 2;
const SCOPE_SESSION: u32 = 3;

#[link(name = "CoreText", kind = "framework")]
extern "C" {
    fn CTFontManagerRegisterFontsForURL(url: CFURLRef, scope: u32, error: *mut CFErrorRef) -> bool;
    fn CTFontManagerUnregisterFontsForURL(url: CFURLRef, scope: u32, error: *mut CFErrorRef)
        -> bool;
    fn CTFontManagerCreateFontDescriptorsFromURL(url: CFURLRef) -> CFArrayRef;
    fn CTFontManagerEnableFontDescriptors(descriptors: CFArrayRef, enable: bool);
    fn CTFontManagerCopyAvailableFontURLs() -> CFArrayRef;
    fn CTFontDescriptorCopyAttribute(descriptor: CFTypeRef, attribute: CFStringRef) -> CFTypeRef;

    static kCTFontFamilyNameAttribute: CFStringRef;
    static kCTFontStyleNameAttribute: CFStringRef;
    static kCTFontNameAttribute: CFStringRef;
    static kCTFontDisplayNameAttribute: CFStringRef;
}

/// macOS Core Text font activation manager.
#[derive(Debug, Default)]
pub struct CoreTextActivator;

impl CoreTextActivator {
    pub fn new() -> Self {
        Self
    }
}

fn file_url(path: &Path) -> CoreResult<CFURL> {
    if !path.exists() {
        return Err(CoreError::Activation {
            path: path.to_path_buf(),
            reason: "Font file does not exist".to_string(),
        });
    }
    CFURL::from_path(path, false).ok_or_else(|| CoreError::Activation {
        path: path.to_path_buf(),
        reason: "Invalid file path".to_string(),
    })
}

fn descriptors(url: &CFURL) -> Option<CFArray<CFType>> {
    let raw = unsafe { CTFontManagerCreateFontDescriptorsFromURL(url.as_concrete_TypeRef()) };
    if raw.is_null() {
        None
    } else {
        Some(unsafe { CFArray::wrap_under_create_rule(raw) })
    }
}

fn set_enabled(path: &Path, url: &CFURL, enable: bool) -> CoreResult<()> {
    let descs = descriptors(url).ok_or_else(|| CoreError::Activation {
        path: path.to_path_buf(),
        reason: "Core Text could not read this font file".to_string(),
    })?;
    unsafe { CTFontManagerEnableFontDescriptors(descs.as_concrete_TypeRef(), enable) };
    Ok(())
}

/// Registers the file; "already registered" errors are expected and ignored.
fn register(url: &CFURL, scope: u32) -> Result<(), String> {
    let mut err: CFErrorRef = std::ptr::null_mut();
    let ok = unsafe { CTFontManagerRegisterFontsForURL(url.as_concrete_TypeRef(), scope, &mut err) };
    if ok {
        return Ok(());
    }
    if err.is_null() {
        return Err("Registration failed".to_string());
    }
    let err = unsafe { CFError::wrap_under_create_rule(err) };
    Err(err.description().to_string())
}

fn is_available(path: &Path) -> bool {
    available_paths().contains(path)
}

fn available_paths() -> HashSet<PathBuf> {
    let raw = unsafe { CTFontManagerCopyAvailableFontURLs() };
    if raw.is_null() {
        return HashSet::new();
    }
    let urls: CFArray<CFURL> = unsafe { CFArray::wrap_under_create_rule(raw) };
    urls.iter().filter_map(|u| u.to_path()).collect()
}

impl FontActivator for CoreTextActivator {
    fn activate(&self, font_path: &Path, scope: ActivationScope) -> CoreResult<()> {
        let url = file_url(font_path)?;
        set_enabled(font_path, &url, true)?;
        if is_available(font_path) {
            return Ok(());
        }
        // Not auto-activated by the OS (e.g. watched folder): register it ourselves.
        let scope = match scope {
            ActivationScope::Persistent => SCOPE_PERSISTENT,
            ActivationScope::Session => SCOPE_SESSION,
        };
        let result = register(&url, scope);
        if is_available(font_path) {
            Ok(())
        } else {
            Err(CoreError::Activation {
                path: font_path.to_path_buf(),
                reason: result
                    .err()
                    .unwrap_or_else(|| "macOS did not make the font available".to_string()),
            })
        }
    }

    fn deactivate(&self, font_path: &Path, _scope: ActivationScope) -> CoreResult<()> {
        if is_system_protected_path(font_path) {
            return Err(CoreError::Activation {
                path: font_path.to_path_buf(),
                reason: "System-protected macOS fonts cannot be deactivated".to_string(),
            });
        }
        let url = file_url(font_path)?;
        // Disabling (rather than unregistering) works for auto-activated fonts and leaves
        // registrations owned by other apps intact.
        set_enabled(font_path, &url, false)
    }

    fn unregister(&self, font_path: &Path) -> CoreResult<()> {
        let url = file_url(font_path)?;
        // Re-enable first so no stale "disabled" record outlives the file.
        let _ = set_enabled(font_path, &url, true);
        for scope in [SCOPE_PERSISTENT, SCOPE_SESSION] {
            let mut err: CFErrorRef = std::ptr::null_mut();
            unsafe {
                if !CTFontManagerUnregisterFontsForURL(url.as_concrete_TypeRef(), scope, &mut err)
                    && !err.is_null()
                {
                    drop(CFError::wrap_under_create_rule(err));
                }
            }
        }
        Ok(())
    }

    fn available_font_paths(&self) -> Option<HashSet<PathBuf>> {
        Some(available_paths())
    }
}

/// Minimal face metadata reported by Core Text, used for formats `ttf-parser`
/// cannot read directly (WOFF, WOFF2, dfont).
#[derive(Debug, Clone)]
pub struct DescribedFace {
    pub family: String,
    pub style: String,
    pub postscript_name: Option<String>,
    pub display_name: Option<String>,
}

fn string_attr(desc: &CFType, attr: CFStringRef) -> Option<String> {
    unsafe {
        let raw = CTFontDescriptorCopyAttribute(desc.as_CFTypeRef(), attr);
        if raw.is_null() {
            return None;
        }
        let value = CFType::wrap_under_create_rule(raw);
        value.downcast::<CFString>().map(|s| s.to_string())
    }
}

pub fn describe_font_file(path: &Path) -> Vec<DescribedFace> {
    let Some(url) = CFURL::from_path(path, false) else {
        return Vec::new();
    };
    let Some(descs) = descriptors(&url) else {
        return Vec::new();
    };
    descs
        .iter()
        .filter_map(|d| unsafe {
            Some(DescribedFace {
                family: string_attr(&d, kCTFontFamilyNameAttribute)?,
                style: string_attr(&d, kCTFontStyleNameAttribute)
                    .unwrap_or_else(|| "Regular".to_string()),
                postscript_name: string_attr(&d, kCTFontNameAttribute),
                display_name: string_attr(&d, kCTFontDisplayNameAttribute),
            })
        })
        .collect()
}
