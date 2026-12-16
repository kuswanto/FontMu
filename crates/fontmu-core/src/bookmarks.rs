//! Security-scoped bookmarks for watched folders.
//!
//! Inside the App Sandbox (Mac App Store builds), a folder picked in an open panel is only
//! readable until the app quits. A security-scoped bookmark saved at pick time lets the app
//! reopen it on the next launch. Outside the sandbox the bookmark is harmless, and if
//! creating one fails the folder simply works as before.

use std::path::{Path, PathBuf};

/// Keeps a resolved bookmark's folder readable until dropped.
pub struct ScopedAccess {
    #[cfg(target_os = "macos")]
    url: core_foundation::url::CFURL,
}

// CFURL is immutable and Core Foundation documents immutable objects as safe to share
// between threads; the library holding these lives behind a mutex.
unsafe impl Send for ScopedAccess {}
unsafe impl Sync for ScopedAccess {}

/// A bookmark resolved at launch.
pub struct ResolvedBookmark {
    pub path: PathBuf,
    /// The bookmark still works but should be recreated (the folder moved or was renamed).
    pub stale: bool,
    pub access: ScopedAccess,
}

#[cfg(target_os = "macos")]
mod imp {
    use super::{ResolvedBookmark, ScopedAccess};
    use core_foundation::base::{kCFAllocatorDefault, TCFType};
    use core_foundation::data::{CFData, CFDataRef};
    use core_foundation::error::{CFError, CFErrorRef};
    use core_foundation::url::{CFURLRef, CFURL};
    use std::path::{Path, PathBuf};

    type CFOptionFlags = std::os::raw::c_ulong;
    type Boolean = u8;

    const CREATION_WITH_SECURITY_SCOPE: CFOptionFlags = 1 << 11;
    const CREATION_SECURITY_SCOPE_READ_ONLY: CFOptionFlags = 1 << 12;
    const RESOLUTION_WITHOUT_UI: CFOptionFlags = 1 << 8;
    const RESOLUTION_WITH_SECURITY_SCOPE: CFOptionFlags = 1 << 10;

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFURLCreateBookmarkData(
            allocator: *const std::ffi::c_void,
            url: CFURLRef,
            options: CFOptionFlags,
            resource_properties_to_include: *const std::ffi::c_void,
            relative_to_url: CFURLRef,
            error: *mut CFErrorRef,
        ) -> CFDataRef;
        fn CFURLCreateByResolvingBookmarkData(
            allocator: *const std::ffi::c_void,
            bookmark: CFDataRef,
            options: CFOptionFlags,
            relative_to_url: CFURLRef,
            resource_properties_to_include: *const std::ffi::c_void,
            is_stale: *mut Boolean,
            error: *mut CFErrorRef,
        ) -> CFURLRef;
        fn CFURLStartAccessingSecurityScopedResource(url: CFURLRef) -> Boolean;
        fn CFURLStopAccessingSecurityScopedResource(url: CFURLRef);
    }

    fn drop_error(err: CFErrorRef) {
        if !err.is_null() {
            drop(unsafe { CFError::wrap_under_create_rule(err) });
        }
    }

    pub fn create(path: &Path) -> Option<Vec<u8>> {
        let url = CFURL::from_path(path, true)?;
        let mut err: CFErrorRef = std::ptr::null_mut();
        let data = unsafe {
            CFURLCreateBookmarkData(
                kCFAllocatorDefault as *const _,
                url.as_concrete_TypeRef(),
                CREATION_WITH_SECURITY_SCOPE | CREATION_SECURITY_SCOPE_READ_ONLY,
                std::ptr::null(),
                std::ptr::null(),
                &mut err,
            )
        };
        if data.is_null() {
            drop_error(err);
            return None;
        }
        let data = unsafe { CFData::wrap_under_create_rule(data) };
        Some(data.bytes().to_vec())
    }

    pub fn resolve(bookmark: &[u8]) -> Option<ResolvedBookmark> {
        let data = CFData::from_buffer(bookmark);
        let mut stale: Boolean = 0;
        let mut err: CFErrorRef = std::ptr::null_mut();
        let raw = unsafe {
            CFURLCreateByResolvingBookmarkData(
                kCFAllocatorDefault as *const _,
                data.as_concrete_TypeRef(),
                RESOLUTION_WITH_SECURITY_SCOPE | RESOLUTION_WITHOUT_UI,
                std::ptr::null(),
                std::ptr::null(),
                &mut stale,
                &mut err,
            )
        };
        if raw.is_null() {
            drop_error(err);
            return None;
        }
        let url = unsafe { CFURL::wrap_under_create_rule(raw) };
        let path: PathBuf = url.to_path()?;
        // Returns false outside the sandbox, where no extension is needed; not an error.
        unsafe { CFURLStartAccessingSecurityScopedResource(url.as_concrete_TypeRef()) };
        Some(ResolvedBookmark {
            path,
            stale: stale != 0,
            access: ScopedAccess { url },
        })
    }

    impl Drop for ScopedAccess {
        fn drop(&mut self) {
            unsafe { CFURLStopAccessingSecurityScopedResource(self.url.as_concrete_TypeRef()) };
        }
    }
}

/// Creates a read-only security-scoped bookmark for `path`, or `None` when the platform
/// has no such concept or macOS refuses (for example, no access to the folder).
pub fn create(path: &Path) -> Option<Vec<u8>> {
    #[cfg(target_os = "macos")]
    {
        imp::create(path)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        None
    }
}

/// Resolves a saved bookmark and starts accessing its folder.
pub fn resolve(bookmark: &[u8]) -> Option<ResolvedBookmark> {
    #[cfg(target_os = "macos")]
    {
        imp::resolve(bookmark)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bookmark;
        None
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn bookmark_round_trip() {
        let dir = std::env::temp_dir().join(format!("fontmu-bm-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bookmark = super::create(&dir).expect("bookmark for a readable folder");
        let resolved = super::resolve(&bookmark).expect("resolves");
        assert_eq!(
            resolved.path.canonicalize().unwrap(),
            dir.canonicalize().unwrap()
        );
        drop(resolved);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
