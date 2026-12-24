use crate::{clock, Db, Settings};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::{collections::VecDeque, sync::Mutex};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::{
    core::HSTRING,
    Data::Xml::Dom::XmlDocument,
    Foundation::TypedEventHandler,
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
};
use windows_sys::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC};

const MONTH: i64 = 30 * 86_400_000;
pub fn setup(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS notifications(
        id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, host TEXT NOT NULL,
        messages TEXT NOT NULL, delivery TEXT NOT NULL);",
    )?;
    prune(db)
}
fn prune(db: &Connection) -> rusqlite::Result<()> {
    db.execute(
        "DELETE FROM notifications WHERE t < ? OR id IN
        (SELECT id FROM notifications ORDER BY id DESC LIMIT -1 OFFSET 500)",
        [clock() - MONTH],
    )?;
    Ok(())
}
pub fn record(
    db: &Connection,
    host: &str,
    t: i64,
    messages: &[String],
    delivery: &[Value],
) -> rusqlite::Result<()> {
    let tx = db.unchecked_transaction()?;
    tx.execute(
        "INSERT INTO notifications(t,host,messages,delivery) VALUES(?,?,?,?)",
        params![
            t,
            host,
            json!(messages).to_string(),
            json!(delivery).to_string()
        ],
    )?;
    prune(&tx)?;
    tx.commit()
}
fn read(db: &Connection) -> rusqlite::Result<Vec<Value>> {
    prune(db)?;
    let mut stmt =
        db.prepare("SELECT id,t,host,messages,delivery FROM notifications ORDER BY id DESC")?;
    let rows = stmt.query_map([], |r| {
        let parse = |i: usize| -> rusqlite::Result<Value> {
            let s = r.get::<_, String>(i)?;
            Ok(serde_json::from_str(&s).unwrap_or_else(|_| json!([])))
        };
        Ok(
            json!({"id":r.get::<_,i64>(0)?,"t":r.get::<_,i64>(1)?,"host":r.get::<_,String>(2)?,
        "messages":parse(3)?,"delivery":parse(4)?}),
        )
    })?;
    rows.collect()
}
#[tauri::command]
pub fn notification_history(db: State<Db>) -> Result<Vec<Value>, String> {
    read(&db.lock().unwrap()).map_err(|e| e.to_string())
}
#[tauri::command]
pub fn clear_notifications(db: State<Db>, through: i64) -> Result<(), String> {
    db.lock()
        .unwrap()
        .execute("DELETE FROM notifications WHERE id <= ?", [through])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

fn restore(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

fn xml(title: &str, body: &str) -> String {
    let escape = |s: &str| {
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    format!(
        r#"<toast><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual><audio silent="true"/></toast>"#,
        escape(title),
        escape(body)
    )
}
type Failure = Box<dyn std::error::Error>;
fn toast(app: &AppHandle, title: &str, body: &str) -> Result<(), Failure> {
    // Keep this worker's WinRT apartment alive until all its local objects drop.
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { RoUninitialize() }
        }
    }
    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let _apartment = Apartment;
    let id = &app.config().identifier;
    let key =
        windows_registry::CURRENT_USER.create(format!(r"Software\Classes\AppUserModelId\{id}"))?;
    key.set_string("DisplayName", "Server Monitor")?;
    key.set_u32("ShowInSettings", 1)?;
    let icon = app.path().app_local_data_dir()?.join("notification.png");
    if !icon.exists() {
        std::fs::write(&icon, include_bytes!("../icons/icon.png"))?;
    }
    key.set_string("IconUri", icon.to_string_lossy())?;
    let notifier =
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id.as_str()))?;
    // An unpackaged app has no Settings entry until its first successful Show.
    match notifier.Setting() {
        Ok(NotificationSetting::Enabled) => {}
        Err(e) if e.code() == windows::core::HRESULT::from_win32(1168) => {}
        Err(e) => return Err(e.into()),
        Ok(_) => return Err("Windows 通知已关闭或受策略限制".into()),
    }
    let doc = XmlDocument::new()?;
    doc.LoadXml(&HSTRING::from(xml(title, body)))?;
    let alert = ToastNotification::CreateToastNotification(&doc)?;
    let handle = app.clone();
    alert.Activated(&TypedEventHandler::new(move |_, _| {
        restore(&handle);
        Ok(())
    }))?;
    notifier.Show(&alert)?;
    Ok(())
}
fn play() -> Result<(), Failure> {
    // Use the Windows sound scheme without redistributing a recording.
    let ok = unsafe {
        PlaySoundW(
            windows_sys::core::w!("SystemNotification"),
            std::ptr::null_mut(),
            SND_ASYNC | SND_ALIAS,
        )
    };
    if ok == 0 {
        return Err("音频设备未接受播放请求".into());
    }
    Ok(())
}

#[derive(Default)]
pub struct Popups(Mutex<VecDeque<Value>>);
fn floating(app: &AppHandle, title: &str, body: &str) -> Result<(), Failure> {
    let state = app.state::<Popups>();
    let mut queue = state.0.lock().unwrap();
    let popup = match app.get_webview_window("popup") {
        Some(win) => win,
        None => WebviewWindowBuilder::new(app, "popup", WebviewUrl::App("index.html#popup".into()))
            .title("GPU 空闲提醒")
            .inner_size(392., 154.)
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .focused(false)
            .focusable(false)
            .build()?,
    };
    let monitor = app.primary_monitor()?.ok_or("找不到主显示器")?;
    let area = monitor.work_area();
    let pad = (18. * monitor.scale_factor()).round() as i32;
    let width = (392. * monitor.scale_factor()).round() as i32;
    popup.set_position(tauri::PhysicalPosition::new(
        area.position.x + (area.size.width as i32 - width - pad).max(0),
        area.position.y + pad,
    ))?;
    if queue.len() >= 50 {
        return Err("悬浮通知队列已满".into());
    }
    queue.push_back(json!({"title":title,"body":body}));
    // The page also drains this queue on first load if the event arrives too early.
    if let Err(e) = popup
        .eval("window.dispatchEvent(new Event('popup-refresh'))")
        .and_then(|_| popup.show())
    {
        queue.pop_back();
        return Err(e.into());
    }
    Ok(())
}
#[tauri::command]
pub async fn popup_next(
    window: WebviewWindow,
    state: State<'_, Popups>,
    open: bool,
) -> Result<Option<Value>, String> {
    if window.label() != "popup" {
        return Err("窗口无效".into());
    }
    if open {
        restore(window.app_handle());
    }
    let mut queue = state.0.lock().unwrap();
    let item = queue.pop_front();
    if item.is_none() {
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(item)
}

pub fn error(delivery: &[Value]) -> Option<String> {
    let errors: Vec<_> = delivery
        .iter()
        .filter_map(|r| {
            r["error"]
                .as_str()
                .map(|e| format!("{} · {e}", r["name"].as_str().unwrap_or("")))
        })
        .collect();
    (!errors.is_empty()).then(|| errors.join("，"))
}
pub async fn deliver(
    app: &AppHandle,
    settings: Settings,
    title: String,
    body: String,
) -> Vec<Value> {
    if !settings.realtime() {
        return Vec::new();
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut delivery = Vec::new();
        let mut send = |name: &str, r: Result<(), Failure>| {
            delivery.push(json!({"name":name,"error":r.err().map(|e|e.to_string())}))
        };
        if settings.toast {
            send("Toast", toast(&app, &title, &body));
        }
        if settings.sound {
            send("提示音", play());
        }
        if settings.floating {
            send("悬浮窗", floating(&app, &title, &body));
        }
        delivery
    })
    .await
    .unwrap_or_else(|e| vec![json!({"name":"通知","error":e.to_string()})])
}
#[tauri::command]
pub async fn test_notification(app: AppHandle, settings: Settings) -> Result<Vec<Value>, String> {
    if !settings.realtime() {
        return Err("请开启 GPU 空闲通知并选择至少一个实时提醒方式".into());
    }
    Ok(deliver(
        &app,
        settings,
        "通知测试 · GPU 已空闲".into(),
        "GPU 0 · 可用 23.5 GiB · 利用率 0%\n这是示例数据，不会写入通知历史。".into(),
    )
    .await)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn silent_and_safe() {
        let s = xml("a&b", "<test>");
        assert!(
            s.contains("a&amp;b")
                && s.contains("&lt;test&gt;")
                && s.contains(r#"<audio silent="true"/>"#)
        )
    }
    #[test]
    fn retention_and_delivery() {
        let db = Connection::open_in_memory().unwrap();
        setup(&db).unwrap();
        let delivery = [
            json!({"name":"Toast","error":"失败"}),
            json!({"name":"提示音","error":null}),
        ];
        assert_eq!(error(&delivery).unwrap(), "Toast · 失败");
        record(&db, "old", clock() - MONTH - 1, &[], &[]).unwrap();
        assert!(read(&db).unwrap().is_empty());
        for i in 0..502 {
            record(&db, "host", clock(), &[i.to_string()], &delivery).unwrap();
        }
        let rows = read(&db).unwrap();
        assert_eq!(rows.len(), 500);
        assert_eq!(rows[0]["messages"][0], "501");
        assert_eq!(rows[499]["delivery"], json!(delivery));
    }
}
