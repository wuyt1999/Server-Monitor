use windows_sys::Win32::{UI::Shell::ShellExecuteW, UI::WindowsAndMessaging::SW_SHOWNORMAL};

fn project_url(site: &str, repo: &str) -> Option<String> {
    let (host, suffix) = match site {
        "github" => ("github.com", ""),
        "gitee" => ("gitee.com", ""),
        "release" => ("github.com", "/releases/latest"),
        _ => return None,
    };
    let (owner, name) = repo.split_once('/')?;
    for part in [owner, name] {
        if part.is_empty()
            || part.starts_with('.')
            || !part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        {
            return None;
        }
    }
    Some(format!("https://{host}/{repo}{suffix}"))
}

// Only open compile-time project links, never a URL supplied by an API response.
#[tauri::command]
pub fn open_project(site: &str) -> Result<(), String> {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../project.json")).map_err(|e| e.to_string())?;
    let key = if site == "release" { "github" } else { site };
    let url =
        project_url(site, config[key].as_str().unwrap_or_default()).ok_or("项目地址尚未配置")?;
    let wide: Vec<_> = url.encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            windows_sys::core::w!("open"),
            wide.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        return Err("无法打开默认浏览器".into());
    }
    Ok(())
}

#[test]
fn restrict_project_links() {
    assert_eq!(
        project_url("release", "example/demo").unwrap(),
        "https://github.com/example/demo/releases/latest"
    );
    assert!(project_url("github", "").is_none());
    assert!(project_url("github", "a/../b").is_none());
    assert!(project_url("github", "a/b?c").is_none());
    assert!(project_url("file", "a/b").is_none());
}
