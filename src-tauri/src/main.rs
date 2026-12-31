#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(windows)]
mod control;
mod idle;
mod notifications;
mod project;
mod tray;
use idle::{Settings, Tracker};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use server_monitor::{valid_host, Session};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{
    async_runtime::{spawn, JoinHandle},
    ipc::Channel,
    Manager, State,
};

type Db = Arc<Mutex<Connection>>;
type Preferences = Mutex<Settings>;
#[derive(Default)]
struct Jobs {
    active: HashMap<String, JoinHandle<()>>,
    stopping: bool,
}
const RETENTION: i64 = 24 * 3_600_000;

fn clock() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn setup_db(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
 CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY, value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS samples(host TEXT NOT NULL,t INTEGER NOT NULL,cpu REAL,ram REAL,gpu REAL,vram REAL,PRIMARY KEY(host,t)) WITHOUT ROWID;
 CREATE INDEX IF NOT EXISTS age ON samples(t);")?;
    db.execute("DELETE FROM samples WHERE t<?1", [clock() - RETENTION])?;
    notifications::setup(db)
}
fn percent(used: Option<f64>, total: Option<f64>) -> Option<f64> {
    let n = total?;
    if n > 0. {
        Some(used? * 100. / n)
    } else {
        None
    }
}
fn point(frame: &Value, t: i64) -> Value {
    let cards = frame["cards"].as_array().unwrap();
    let sum = |key: &str| cards.iter().map(|c| c[key].as_f64()).sum::<Option<f64>>();
    let gpu = if cards.is_empty() {
        None
    } else {
        sum("busy_pct").map(|s| s / cards.len() as f64)
    };
    let ram = &frame["ram"];
    json!({"t":t,"cpu":frame["cpu_pct"],"ram":percent(ram["used_bytes"].as_f64(),ram["total_bytes"].as_f64()),
        "gpu":gpu,"vram":percent(sum("used_bytes"),sum("total_bytes"))})
}
fn save(db: &Connection, host: &str, p: &Value, prune: bool) -> rusqlite::Result<()> {
    db.execute(
        "INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?)",
        params![
            host,
            p["t"].as_i64(),
            p["cpu"].as_f64(),
            p["ram"].as_f64(),
            p["gpu"].as_f64(),
            p["vram"].as_f64()
        ],
    )?;
    if prune {
        db.execute("DELETE FROM samples WHERE t<?", [clock() - RETENTION])?;
    }
    Ok(())
}
#[derive(serde::Serialize)]
struct HistoryPoint {
    t: i64,
    cpu: Option<f64>,
    ram: Option<f64>,
    gpu: Option<f64>,
    vram: Option<f64>,
}
fn read_history(db: &Connection, host: &str, now: i64) -> rusqlite::Result<Vec<HistoryPoint>> {
    let mut stmt = db.prepare(
        "SELECT t,cpu,ram,gpu,vram FROM samples WHERE host=? AND t BETWEEN ? AND ? ORDER BY t",
    )?;
    let rows = stmt.query_map(params![host, now - RETENTION, now], |r| {
        Ok(HistoryPoint {
            t: r.get(0)?,
            cpu: r.get(1)?,
            ram: r.get(2)?,
            gpu: r.get(3)?,
            vram: r.get(4)?,
        })
    })?;
    rows.collect()
}
#[tauri::command]
async fn history(host: String, db: State<'_, Db>) -> Result<Vec<HistoryPoint>, String> {
    let db = db.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_history(&db.lock().unwrap(), &host, clock()).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
fn load_settings(db: &Connection) -> Settings {
    db.query_row("SELECT value FROM preferences WHERE id=1", [], |r| {
        r.get::<_, String>(0)
    })
    .ok()
    .and_then(|s| serde_json::from_str::<Settings>(&s).ok())
    .filter(Settings::valid)
    .unwrap_or_default()
}
#[tauri::command]
fn configure(settings: Settings, prefs: State<Preferences>, db: State<Db>) -> Result<(), String> {
    if !settings.valid() {
        return Err("请检查 GPU 状态与通知阈值范围".into());
    }
    let encoded = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    db.lock()
        .unwrap()
        .execute("INSERT OR REPLACE INTO preferences VALUES(1,?)", [encoded])
        .map_err(|e| e.to_string())?;
    *prefs.lock().unwrap() = settings;
    Ok(())
}
#[tauri::command]
async fn ssh_aliases() -> Result<Vec<String>, String> {
    let home = std::env::var_os("USERPROFILE").ok_or("找不到用户目录")?;
    read_aliases(&std::path::PathBuf::from(home).join(".ssh/config"))
}

fn read_aliases(path: &std::path::Path) -> Result<Vec<String>, String> {
    let cfg = match std::fs::read_to_string(path) {
        Ok(config) => config,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut aliases = Vec::new();
    for line in cfg.trim_start_matches('\u{feff}').lines() {
        let mut words = line
            .split('#')
            .next()
            .unwrap_or_default()
            .split_whitespace();
        if words.next().is_some_and(|s| s.eq_ignore_ascii_case("Host")) {
            aliases.extend(words.filter(|s| valid_host(s)).map(str::to_owned));
        }
    }
    aliases.sort_unstable();
    aliases.dedup();
    Ok(aliases)
}

#[tauri::command]
fn profiles(prefs: State<Preferences>) -> Value {
    let initial = std::env::args().skip(1).collect::<Vec<_>>();
    let host = initial
        .get(1)
        .filter(|h| initial[0] == "--host" && valid_host(h));
    json!({"host":host,"settings":*prefs.lock().unwrap(),"tray":tray::ready()})
}
async fn stream(
    host: &str,
    interval: u32,
    db: &Db,
    events: &Channel<Value>,
    app: &tauri::AppHandle,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut s = Session::open(host, interval, 0, false).await?;
    let start = Instant::now();
    let mut tracker = Tracker::default();
    loop {
        let (_, mut frame) = s.next_frame().await?;
        let settings = *app.state::<Preferences>().lock().unwrap();
        let alerts = tracker.observe(&mut frame, settings, start.elapsed(), interval);
        let p = point(&frame, clock());
        let mut notification_error = None;
        if !alerts.is_empty() {
            let delivery = notifications::deliver(
                app,
                settings,
                format!("{} · {} 张 GPU 满足空闲通知条件", host, alerts.len()),
                alerts.join("\n"),
            )
            .await;
            notification_error = notifications::error(&delivery);
            if settings.history {
                if let Err(e) = notifications::record(
                    &db.lock().unwrap(),
                    host,
                    p["t"].as_i64().unwrap(),
                    &alerts,
                    &delivery,
                ) {
                    notification_error = Some(format!(
                        "通知历史保存失败 · {e} {}",
                        notification_error.unwrap_or_default()
                    ));
                }
            }
        }
        let prune = frame["seq"].as_u64().unwrap_or_default() % 60 == 1;
        let warning = save(&db.lock().unwrap(), host, &p, prune)
            .err()
            .map(|e| e.to_string());
        if events
            .send(json!({"state":"online","frame":frame,"point":p,"warning":warning,"alerts":settings.history.then_some(alerts),"notificationError":notification_error}))
            .is_err()
        {
            return Ok(());
        }
    }
}
#[tauri::command]
fn connect(
    app: tauri::AppHandle,
    host: String,
    interval: u32,
    events: Channel<Value>,
    db: State<Db>,
    jobs: State<Mutex<Jobs>>,
) -> Result<(), String> {
    if !valid_host(&host) || ![1, 2, 5, 10].contains(&interval) {
        return Err("SSH 地址或采样间隔无效".into());
    }
    let mut jobs = jobs.lock().unwrap();
    if jobs.stopping {
        return Err("正在退出".into());
    }
    if let Some(old) = jobs.active.remove(&host) {
        old.abort()
    }
    let db = db.inner().clone();
    jobs.active.insert(
        host.clone(),
        spawn(async move {
            while let Err(e) = stream(&host, interval, &db, &events, &app).await {
                if events
                    .send(json!({"state":"retry","error":e.to_string()}))
                    .is_err()
                {
                    break;
                }
                tokio::time::sleep(Duration::from_secs(15)).await;
            }
        }),
    );
    Ok(())
}
#[tauri::command]
async fn disconnect(
    host: String,
    forget: bool,
    jobs: State<'_, Mutex<Jobs>>,
    db: State<'_, Db>,
) -> Result<(), String> {
    let old = jobs.lock().unwrap().active.remove(&host);
    if let Some(old) = old {
        old.abort();
        // Finish any in-flight write before erasing this server's history.
        let _ = old.await;
    }
    if forget {
        let conn = db.lock().unwrap();
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM notifications WHERE host=?", [&host])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM samples WHERE host=?", [host])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    Ok(())
}
fn restore_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        // Pair Tauri hide() with show() so Tao's visibility flag stays in sync.
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn main() {
    let context = tauri::generate_context!();
    #[cfg(windows)]
    control::dispatch(&context.config().identifier);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            restore_main(app);
        }))
        .manage(Mutex::new(Jobs::default()))
        .manage(notifications::Popups::default())
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                tray::install(&window);
                if let Some(monitor) = window.current_monitor()? {
                    let size = monitor.size().to_logical::<f64>(monitor.scale_factor());
                    if size.width < 1490. || size.height < 1040. {
                        window.set_size(tauri::LogicalSize::new(
                            (size.width - 40.).clamp(960., 1460.),
                            (size.height - 100.).clamp(680., 958.),
                        ))?;
                        window.center()?;
                    }
                }
            }
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let conn = Connection::open(dir.join("metrics.sqlite3"))?;
            setup_db(&conn)?;
            app.manage(Preferences::new(load_settings(&conn)));
            app.manage(Arc::new(Mutex::new(conn)));
            #[cfg(windows)]
            control::listen(app.handle().clone())?;
            Ok(())
        })
        .on_window_event(|win, event| {
            if win.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let hide = win.state::<Preferences>().lock().unwrap().close_to_tray;
                if hide && tray::should_hide() && win.hide().is_ok() {
                    api.prevent_close();
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                for (_, job) in win.state::<Mutex<Jobs>>().lock().unwrap().active.drain() {
                    job.abort();
                }
                if let Some(popup) = win.get_webview_window("popup") {
                    let _ = popup.destroy();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            project::open_project,
            profiles,
            ssh_aliases,
            connect,
            disconnect,
            history,
            configure,
            notifications::test_notification,
            notifications::popup_next,
            notifications::notification_history,
            notifications::clear_notifications
        ])
        .run(context)
        .expect("failed to run Server Monitor");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ssh_aliases_follow_config_edits() {
        let path = std::env::temp_dir().join(format!("server-monitor-ssh-{}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        let config = path.join("config");
        assert!(read_aliases(&config).unwrap().is_empty());
        std::fs::write(
            &config,
            "\u{feff}Host lab lab2 # comment\r\nHost *\nhost lab",
        )
        .unwrap();
        assert_eq!(read_aliases(&config).unwrap(), ["lab", "lab2"]);
        std::fs::write(&config, "Host cloud\n  HostName server").unwrap();
        assert_eq!(read_aliases(&config).unwrap(), ["cloud"]);
        std::fs::remove_file(&config).unwrap();
        assert!(read_aliases(&config).unwrap().is_empty());
        std::fs::remove_dir(path).unwrap();
    }

    #[test]
    fn gpu_rules_survive_preferences_reload() {
        let db = Connection::open_in_memory().unwrap();
        setup_db(&db).unwrap();
        let settings = Settings {
            status_window: 45,
            idle_busy: 12,
            idle_memory: 18,
            low_busy: 32,
            low_memory: 40,
            alert_window: 10,
            max_busy: 7,
            min_free: 12,
            seconds: 60,
            ..Settings::default()
        };
        let encoded = serde_json::to_string(&settings).unwrap();
        db.execute("INSERT OR REPLACE INTO preferences VALUES(1,?)", [encoded])
            .unwrap();
        assert_eq!(load_settings(&db), settings);
    }

    #[test]
    fn totals_and_missing_data() {
        let frame = json!({"cpu_pct":23.0,"ram":{"used_bytes":1,"total_bytes":4},"cards":[{"busy_pct":80,"total_bytes":2,"used_bytes":1},{"busy_pct":0,"total_bytes":8,"used_bytes":2}]});
        let p = point(&frame, 1);
        assert_eq!(
            p,
            json!({"t":1,"cpu":23.0,"ram":25.0,"gpu":40.0,"vram":30.0})
        );
        assert!(point(&json!({"cards":[]}), 1)["gpu"].is_null());
        assert!(point(&json!({"cards":[{}]}), 1)["vram"].is_null());
    }
    #[test]
    fn history_covers_one_day_and_excludes_other_hosts() {
        let db = Connection::open_in_memory().unwrap();
        setup_db(&db).unwrap();
        let now = clock();
        let day = 86_400_000;
        for t in [now - day - 1, now - day, now - 12 * 3_600_000, now, now + 1] {
            save(&db, "a", &json!({"t":t,"cpu":37}), false).unwrap();
        }
        save(&db, "b", &json!({"t":now}), false).unwrap();
        let points = read_history(&db, "a", now).unwrap();
        assert_eq!(points.len(), 3);
        assert_eq!(points[0].t, now - day);
        assert_eq!(points[2].t, now);
        assert_eq!(points[1].cpu, Some(37.));
        assert!(points[1].gpu.is_none());
    }
    #[test]
    fn retention_and_isolation() {
        let db = Connection::open_in_memory().unwrap();
        setup_db(&db).unwrap();
        for (host, t) in [("a", 1), ("a", clock()), ("b", clock())] {
            save(&db, host, &json!({"t":t}), true).unwrap();
        }
        let n: i32 = db
            .query_row("SELECT COUNT(*) FROM samples", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 2);
    }
}
