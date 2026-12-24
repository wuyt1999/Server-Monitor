//! Windows notification area icon and context menu.
use std::{
    ptr::null,
    sync::atomic::{AtomicBool, Ordering},
};
use windows_sys::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
        UI::{Shell::*, WindowsAndMessaging::*},
    },
};

const MESSAGE: u32 = WM_APP + 873;
const KEY_SELECT: u32 = NIN_SELECT | 1;
const ID: u32 = 1;
static READY: AtomicBool = AtomicBool::new(false);
static EXIT: AtomicBool = AtomicBool::new(false);

pub fn ready() -> bool {
    READY.load(Ordering::Acquire)
}
pub fn should_hide() -> bool {
    ready() && !EXIT.load(Ordering::Acquire)
}

fn data(hwnd: HWND) -> NOTIFYICONDATAW {
    NOTIFYICONDATAW {
        cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
        hWnd: hwnd,
        uID: ID,
        ..Default::default()
    }
}
fn text<const N: usize>(s: &str) -> [u16; N] {
    let mut buf = [0; N];
    let mut i = 0;
    for c in s.chars() {
        if i + c.len_utf16() >= N {
            break;
        }
        i += c.encode_utf16(&mut buf[i..]).len();
    }
    buf
}
fn add(hwnd: HWND) -> bool {
    // The icon belongs to the window and stays valid until WM_NCDESTROY.
    unsafe {
        let mut icon = SendMessageW(hwnd, WM_GETICON, ICON_SMALL as usize, 0) as HICON;
        if icon.is_null() {
            icon = SendMessageW(hwnd, WM_GETICON, ICON_BIG as usize, 0) as HICON
        }
        if icon.is_null() {
            icon = LoadIconW(std::ptr::null_mut(), IDI_APPLICATION)
        }
        let mut d = data(hwnd);
        d.uFlags = NIF_ICON | NIF_TIP | NIF_MESSAGE | NIF_SHOWTIP;
        d.hIcon = icon;
        d.szTip = text("Server Monitor · 左键打开，右键退出");
        d.uCallbackMessage = MESSAGE;
        if Shell_NotifyIconW(NIM_ADD, &d) == 0 {
            return false;
        }
        d.Anonymous.uVersion = NOTIFYICON_VERSION_4;
        Shell_NotifyIconW(NIM_SETVERSION, &d);
        true
    }
}
pub fn install(window: &tauri::WebviewWindow) {
    let Ok(handle) = window.hwnd() else { return };
    let hwnd = handle.0;
    // Invoked on the Tauri event-loop thread that owns this HWND. The subclass
    // stores only a registered message number, never a pointer into Rust.
    unsafe {
        let created = RegisterWindowMessageW(w!("TaskbarCreated"));
        if SetWindowSubclass(hwnd, Some(callback), ID as usize, created as usize) != 0 {
            READY.store(add(hwnd), Ordering::Release);
        }
    }
}
fn restore(hwnd: HWND) {
    unsafe {
        ShowWindow(
            hwnd,
            if IsIconic(hwnd) != 0 {
                SW_RESTORE
            } else {
                SW_SHOW
            },
        );
        SetForegroundWindow(hwnd);
    }
}
fn popup(hwnd: HWND) {
    unsafe {
        let menu = CreatePopupMenu();
        if menu.is_null() {
            restore(hwnd);
            return;
        }
        AppendMenuW(menu, MF_STRING, 1, w!("打开 Server Monitor"));
        AppendMenuW(menu, MF_SEPARATOR, 0, null());
        AppendMenuW(menu, MF_STRING, 2, w!("退出"));
        let mut pt = POINT::default();
        GetCursorPos(&mut pt);
        SetForegroundWindow(hwnd);
        let item = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON,
            pt.x,
            pt.y,
            0,
            hwnd,
            null(),
        );
        DestroyMenu(menu);
        PostMessageW(hwnd, WM_NULL, 0, 0);
        match item {
            1 => restore(hwnd),
            2 => {
                EXIT.store(true, Ordering::Release);
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
            _ => {}
        }
    }
}
unsafe extern "system" fn callback(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    created: usize,
) -> LRESULT {
    if msg == MESSAGE {
        // Version 4 sends semantic events in addition to raw mouse messages.
        let legacy = (lparam as u32) >> 16 == 0;
        match (lparam as u32) & 0xffff {
            NIN_SELECT | KEY_SELECT => restore(hwnd),
            WM_LBUTTONUP if legacy => restore(hwnd),
            WM_CONTEXTMENU => popup(hwnd),
            WM_RBUTTONUP if legacy => popup(hwnd),
            _ => {}
        }
        return 0;
    }
    if msg == WM_NCDESTROY {
        READY.store(false, Ordering::Release);
        Shell_NotifyIconW(NIM_DELETE, &data(hwnd));
        RemoveWindowSubclass(hwnd, Some(callback), id);
    } else if created != 0 && msg as usize == created {
        let ok = add(hwnd);
        READY.store(ok, Ordering::Release);
        if !ok {
            restore(hwnd)
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn notification_text_respects_utf16_boundaries() {
        assert_eq!(text::<3>("中🙂"), [0x4e2d, 0, 0]);
        assert_eq!(text::<3>("🙂!"), [0xd83d, 0xde42, 0]);
    }
}
