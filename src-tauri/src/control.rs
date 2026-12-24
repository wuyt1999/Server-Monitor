use std::{
    io,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    process, ptr, thread,
};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{
        CreateEventW, OpenEventW, OpenProcess, SetEvent, WaitForSingleObject, EVENT_MODIFY_STATE,
        INFINITE, PROCESS_SYNCHRONIZE,
    },
    UI::WindowsAndMessaging::{FindWindowW, GetWindowThreadProcessId},
};

#[derive(Debug, PartialEq)]
enum Action {
    Launch,
    Quit,
    Restart,
}

fn parse(args: &[String]) -> Result<Action, i32> {
    match args {
        [s] if s == "--quit" => Ok(Action::Quit),
        [s] if s == "--restart" => Ok(Action::Restart),
        _ if args
            .iter()
            .any(|s| matches!(s.as_str(), "--quit" | "--restart")) =>
        {
            Err(2)
        }
        _ => Ok(Action::Launch),
    }
}

pub fn dispatch(id: &str) {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    let action = parse(&args).unwrap_or_else(|code| process::exit(code));
    if action == Action::Launch {
        return;
    }
    if let Err(err) = stop(id) {
        eprintln!("Server Monitor: {err}");
        process::exit(1);
    }
    // On restart this process becomes the new instance, without spawning another copy.
    if action == Action::Quit {
        process::exit(0);
    }
}

fn wide(s: String) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn event_name(id: &str, pid: u32) -> Vec<u16> {
    wide(format!(r"Local\{id}.quit.{pid}"))
}

fn owned(handle: HANDLE) -> io::Result<OwnedHandle> {
    if handle.is_null() {
        Err(io::Error::last_os_error())
    } else {
        Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
    }
}

fn exited(handle: &OwnedHandle, ms: u32) -> io::Result<bool> {
    match unsafe { WaitForSingleObject(handle.as_raw_handle(), ms) } {
        WAIT_OBJECT_0 => Ok(true),
        WAIT_TIMEOUT => Ok(false),
        _ => Err(io::Error::last_os_error()),
    }
}

fn stop(id: &str) -> io::Result<()> {
    // tauri-plugin-single-instance 2.4 uses this hidden IPC endpoint even in tray mode.
    let class = wide(format!("{id}-sic"));
    let title = wide(format!("{id}-siw"));
    let endpoint = unsafe { FindWindowW(class.as_ptr(), title.as_ptr()) };
    if endpoint.is_null() {
        return Ok(());
    }
    let mut pid = 0;
    if unsafe { GetWindowThreadProcessId(endpoint, &mut pid) } == 0 {
        return Err(io::Error::last_os_error());
    }
    let process = owned(unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) })?;
    let name = event_name(id, pid);
    // The plugin registers before setup. Allow time for the listener to start.
    for _ in 0..100 {
        match owned(unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr()) }) {
            Ok(event) => {
                if unsafe { SetEvent(event.as_raw_handle()) } == 0 {
                    return Err(io::Error::last_os_error());
                }
                if exited(&process, 15000)? {
                    return Ok(());
                }
                return Err(io::ErrorKind::TimedOut.into());
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                if exited(&process, 50)? {
                    return Ok(());
                }
            }
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::other("Running instance did not accept shutdown"))
}

pub fn listen(app: tauri::AppHandle) -> io::Result<()> {
    let name = event_name(&app.config().identifier, process::id());
    let event = owned(unsafe { CreateEventW(ptr::null(), 0, 0, name.as_ptr()) })?;
    thread::Builder::new()
        .name("shutdown".into())
        .spawn(move || {
            if !matches!(exited(&event, INFINITE), Ok(true)) {
                return;
            }
            let jobs = {
                let state = app.state::<std::sync::Mutex<super::Jobs>>();
                let mut jobs = state.lock().unwrap();
                jobs.stopping = true;
                jobs.active.drain().map(|(_, job)| job).collect::<Vec<_>>()
            };
            for job in &jobs {
                job.abort();
            }
            tauri::async_runtime::block_on(async {
                for job in jobs {
                    let _ = job.await;
                }
            });
            // Destroy bypasses close-to-tray and runs the native tray cleanup.
            if let Some(window) = app.get_webview_window("main") {
                if window.destroy().is_ok() {
                    return;
                }
            }
            app.exit(0);
        })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn controls_are_standalone() {
        assert_eq!(parse(&[]), Ok(Action::Launch));
        assert_eq!(parse(&["--host".into(), "lab".into()]), Ok(Action::Launch));
        assert_eq!(parse(&["--quit".into()]), Ok(Action::Quit));
        assert_eq!(parse(&["--restart".into()]), Ok(Action::Restart));
        assert_eq!(parse(&["--quit".into(), "--restart".into()]), Err(2));
        assert_eq!(
            parse(&["--restart".into(), "--host".into(), "lab".into()]),
            Err(2)
        );
    }
}
