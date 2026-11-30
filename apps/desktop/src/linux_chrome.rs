//! Linux GTK4 titlebar polish.
//!
//! NSH's Linux host overlays native `gtk::WindowControls` (`Start` and `End`) when
//! `titleBar.style = "hidden"`. On Linux desktops without an explicit
//! `gtk-decoration-layout`, GTK4 defaults to `"menu:minimize,maximize,close"`, which
//! renders a misaligned 16px application-menu icon in the top-left corner once the
//! app's hicolor icon is installed.
//!
//! In addition, GTK4's default theme can leave a stray solid gray background/focus
//! pill on `windowcontrols button` (most visibly on the first button, `minimize`, when
//! it receives initial GTK window focus or light/dark theme mismatch).
//!
//! This module strips `"menu"` and `"icon"` tokens from the process-local `GtkSettings`
//! `gtk-decoration-layout` on the GTK main loop and installs a lightweight GTK4 CSS
//! provider that keeps all `windowcontrols` buttons uniformly transparent at rest with
//! clean `alpha(currentColor, ...)` hover/active states. Symbols are resolved lazily
//! via `dlsym(RTLD_DEFAULT, ...)` so headless test runners and non-GTK binaries incur
//! zero extra link dependencies.

#[cfg(target_os = "linux")]
use std::ffi::{CStr, CString, c_char, c_int, c_uint, c_void};
#[cfg(target_os = "linux")]
use std::sync::Once;
#[cfg(target_os = "linux")]
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};

/// Process-local GTK4 CSS for overlaid `GtkWindowControls` buttons so `minimize`,
/// `maximize`, and `close` never show a stray solid background or focus ring at rest,
/// share a uniform secondary ink tone (`--text-secondary`), and track the app's active
/// light/dark theme independently of the host OS GTK theme (Phase 8E-Craft D-12).
pub(crate) fn window_controls_css(dark: bool) -> String {
    let (rest, hover, hover_bg, active_bg) = if dark {
        (
            "#A1A1AA",
            "#FAFAFA",
            "rgba(250, 250, 250, 0.12)",
            "rgba(250, 250, 250, 0.20)",
        )
    } else {
        (
            "#52525B",
            "#09090B",
            "rgba(9, 9, 11, 0.08)",
            "rgba(9, 9, 11, 0.14)",
        )
    };
    format!(
        "windowcontrols button, \
windowcontrols button:focus, \
windowcontrols button:focus-visible, \
windowcontrols button:disabled, \
windowcontrols button:backdrop {{ \
  background: none; \
  background-color: transparent; \
  background-image: none; \
  border-color: transparent; \
  box-shadow: none; \
  outline: none; \
  color: {rest}; \
  opacity: 1; \
}} \
windowcontrols button > image, \
windowcontrols button:focus > image, \
windowcontrols button:focus-visible > image, \
windowcontrols button:disabled > image, \
windowcontrols button:backdrop > image {{ \
  background: none; \
  background-color: transparent; \
  background-image: none; \
  box-shadow: none; \
  color: {rest}; \
  opacity: 1; \
}} \
windowcontrols button:hover:not(:disabled) > image {{ \
  background-color: {hover_bg}; \
  color: {hover}; \
}} \
windowcontrols button:active:not(:disabled) > image {{ \
  background-color: {active_bg}; \
  color: {hover}; \
}}"
    )
}

/// Removes `"menu"` and `"icon"` items from a GTK `gtk-decoration-layout` string while
/// preserving button order and the `:` left/right split. Returns `None` if nothing
/// changed.
pub(crate) fn strip_menu_from_decoration_layout(layout: &str) -> Option<String> {
    let filter_side = |side: &str| -> String {
        side.split(',')
            .map(str::trim)
            .filter(|tok| !tok.is_empty() && *tok != "menu" && *tok != "icon")
            .collect::<Vec<_>>()
            .join(",")
    };
    let cleaned = if let Some((left, right)) = layout.split_once(':') {
        format!("{}:{}", filter_side(left), filter_side(right))
    } else {
        filter_side(layout)
    };
    (cleaned != layout).then_some(cleaned)
}

#[cfg(target_os = "linux")]
static CHROME_IS_DARK: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "linux")]
static CSS_PROVIDER: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());

#[cfg(target_os = "linux")]
pub(crate) fn strip_titlebar_icon_once() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| unsafe {
        schedule_gtk_layout_strip();
    });
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn strip_titlebar_icon_once() {}

/// Syncs the overlaid GTK4 window controls ink tone with the app's active light/dark theme.
#[cfg(target_os = "linux")]
pub(crate) fn set_window_chrome_dark(dark: bool) {
    CHROME_IS_DARK.store(dark, Ordering::Relaxed);
    unsafe {
        let idle_ptr = resolve_sym(c"g_idle_add");
        if idle_ptr.is_null() {
            return;
        }
        let g_idle_add: GIdleAddFn = std::mem::transmute(idle_ptr);
        g_idle_add(
            apply_window_controls_css_on_main_thread,
            std::ptr::null_mut(),
        );
    }
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn set_window_chrome_dark(_dark: bool) {}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

#[cfg(target_os = "linux")]
type GSourceFunc = unsafe extern "C" fn(*mut c_void) -> c_int;
#[cfg(target_os = "linux")]
type GIdleAddFn = unsafe extern "C" fn(GSourceFunc, *mut c_void) -> u32;
#[cfg(target_os = "linux")]
type GtkSettingsGetDefaultFn = unsafe extern "C" fn() -> *mut c_void;
#[cfg(target_os = "linux")]
type GObjectGetStrFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, *mut *mut c_char, *const c_void);
#[cfg(target_os = "linux")]
type GObjectSetStrFn =
    unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char, *const c_void);
#[cfg(target_os = "linux")]
type GFreeFn = unsafe extern "C" fn(*mut c_void);
#[cfg(target_os = "linux")]
type GdkDisplayGetDefaultFn = unsafe extern "C" fn() -> *mut c_void;
#[cfg(target_os = "linux")]
type GtkCssProviderNewFn = unsafe extern "C" fn() -> *mut c_void;
#[cfg(target_os = "linux")]
type GtkCssProviderLoadFromStringFn = unsafe extern "C" fn(*mut c_void, *const c_char);
#[cfg(target_os = "linux")]
type GtkStyleContextAddProviderForDisplayFn =
    unsafe extern "C" fn(*mut c_void, *mut c_void, c_uint);

#[cfg(target_os = "linux")]
unsafe fn resolve_sym(name: &CStr) -> *mut c_void {
    // RTLD_DEFAULT is NULL (0) on glibc/musl Linux.
    unsafe { dlsym(std::ptr::null_mut(), name.as_ptr()) }
}

#[cfg(target_os = "linux")]
unsafe fn schedule_gtk_layout_strip() {
    let idle_ptr = unsafe { resolve_sym(c"g_idle_add") };
    let settings_ptr = unsafe { resolve_sym(c"gtk_settings_get_default") };
    if idle_ptr.is_null() || settings_ptr.is_null() {
        return;
    }
    let g_idle_add: GIdleAddFn = unsafe { std::mem::transmute(idle_ptr) };
    unsafe {
        g_idle_add(apply_on_gtk_main_thread, std::ptr::null_mut());
    }
}

#[cfg(target_os = "linux")]
unsafe extern "C" fn apply_on_gtk_main_thread(_data: *mut c_void) -> c_int {
    const G_SOURCE_REMOVE: c_int = 0;
    let settings_ptr = unsafe { resolve_sym(c"gtk_settings_get_default") };
    let get_ptr = unsafe { resolve_sym(c"g_object_get") };
    let set_ptr = unsafe { resolve_sym(c"g_object_set") };
    let free_ptr = unsafe { resolve_sym(c"g_free") };
    if settings_ptr.is_null() || get_ptr.is_null() || set_ptr.is_null() || free_ptr.is_null() {
        return G_SOURCE_REMOVE;
    }

    let gtk_settings_get_default: GtkSettingsGetDefaultFn =
        unsafe { std::mem::transmute(settings_ptr) };
    let g_object_get: GObjectGetStrFn = unsafe { std::mem::transmute(get_ptr) };
    let g_object_set: GObjectSetStrFn = unsafe { std::mem::transmute(set_ptr) };
    let g_free: GFreeFn = unsafe { std::mem::transmute(free_ptr) };

    let settings = unsafe { gtk_settings_get_default() };
    if settings.is_null() {
        return G_SOURCE_REMOVE;
    }

    let mut current_ptr: *mut c_char = std::ptr::null_mut();
    unsafe {
        g_object_get(
            settings,
            c"gtk-decoration-layout".as_ptr(),
            &mut current_ptr,
            std::ptr::null(),
        );
    }

    let current = if current_ptr.is_null() {
        "menu:minimize,maximize,close".to_owned()
    } else {
        let s = unsafe { CStr::from_ptr(current_ptr) }
            .to_string_lossy()
            .into_owned();
        unsafe { g_free(current_ptr.cast()) };
        s
    };

    if let Some(cleaned) = strip_menu_from_decoration_layout(&current)
        && let Ok(c_cleaned) = CString::new(cleaned)
    {
        unsafe {
            g_object_set(
                settings,
                c"gtk-decoration-layout".as_ptr(),
                c_cleaned.as_ptr(),
                std::ptr::null(),
            );
        }
    }

    unsafe {
        install_window_controls_css();
    }

    G_SOURCE_REMOVE
}

#[cfg(target_os = "linux")]
unsafe extern "C" fn apply_window_controls_css_on_main_thread(_data: *mut c_void) -> c_int {
    const G_SOURCE_REMOVE: c_int = 0;
    unsafe {
        install_window_controls_css();
    }
    G_SOURCE_REMOVE
}

#[cfg(target_os = "linux")]
unsafe fn install_window_controls_css() {
    // GTK_STYLE_PROVIDER_PRIORITY_APPLICATION is 600; +1 overrides default theme and
    // host application CSS while still yielding to USER (800).
    const PRIORITY_APP_OVERRIDE: c_uint = 601;

    let display_ptr = unsafe { resolve_sym(c"gdk_display_get_default") };
    let new_ptr = unsafe { resolve_sym(c"gtk_css_provider_new") };
    let load_ptr = unsafe { resolve_sym(c"gtk_css_provider_load_from_string") };
    let add_ptr = unsafe { resolve_sym(c"gtk_style_context_add_provider_for_display") };
    if display_ptr.is_null() || new_ptr.is_null() || load_ptr.is_null() || add_ptr.is_null() {
        return;
    }

    let gdk_display_get_default: GdkDisplayGetDefaultFn =
        unsafe { std::mem::transmute(display_ptr) };
    let gtk_css_provider_new: GtkCssProviderNewFn = unsafe { std::mem::transmute(new_ptr) };
    let gtk_css_provider_load_from_string: GtkCssProviderLoadFromStringFn =
        unsafe { std::mem::transmute(load_ptr) };
    let gtk_style_context_add_provider_for_display: GtkStyleContextAddProviderForDisplayFn =
        unsafe { std::mem::transmute(add_ptr) };

    let mut provider = CSS_PROVIDER.load(Ordering::Relaxed);
    if provider.is_null() {
        let display = unsafe { gdk_display_get_default() };
        if display.is_null() {
            return;
        }
        provider = unsafe { gtk_css_provider_new() };
        if provider.is_null() {
            return;
        }
        unsafe {
            gtk_style_context_add_provider_for_display(display, provider, PRIORITY_APP_OVERRIDE);
        }
        CSS_PROVIDER.store(provider, Ordering::Relaxed);
    }

    let css = window_controls_css(CHROME_IS_DARK.load(Ordering::Relaxed));
    if let Ok(c_css) = CString::new(css) {
        unsafe {
            gtk_css_provider_load_from_string(provider, c_css.as_ptr());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{strip_menu_from_decoration_layout, window_controls_css};

    #[test]
    fn strips_menu_and_icon_while_keeping_window_buttons() {
        assert_eq!(
            strip_menu_from_decoration_layout("menu:minimize,maximize,close").as_deref(),
            Some(":minimize,maximize,close")
        );
        assert_eq!(
            strip_menu_from_decoration_layout("icon,menu:minimize,maximize,close").as_deref(),
            Some(":minimize,maximize,close")
        );
        assert_eq!(
            strip_menu_from_decoration_layout("close,minimize,maximize:menu").as_deref(),
            Some("close,minimize,maximize:")
        );
        assert_eq!(
            strip_menu_from_decoration_layout(":minimize,maximize,close"),
            None
        );
    }

    #[test]
    fn window_controls_css_clears_focus_and_disabled_backgrounds() {
        let light = window_controls_css(false);
        let dark = window_controls_css(true);
        for css in [&light, &dark] {
            assert!(css.contains("windowcontrols button:focus"));
            assert!(css.contains("windowcontrols button:disabled"));
            assert!(css.contains("background-color: transparent"));
            assert!(css.contains("opacity: 1"));
        }
        assert!(light.contains("color: #52525B"));
        assert!(dark.contains("color: #A1A1AA"));
    }
}
