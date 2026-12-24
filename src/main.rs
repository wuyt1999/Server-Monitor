use serde_json::Value;
use server_monitor::{valid_host, Session};
use std::{env, error::Error};
const USAGE: &str = "server-monitor HOST [--interval 2] [--count 10] [--json] [--verify]";

fn show(frame: &Value) {
    println!(
        "\n#{:>3}  {} CPUs  {} PIDs  {} ms/scan  {} ms CPU",
        frame["seq"],
        frame["logical_cpus"],
        frame["pids"],
        frame["cost"]["scan_ms"],
        frame["cost"]["cpu_ms"]
    );
    if let Some(err) = frame["gpu_error"].as_str() {
        eprintln!("GPU: {err}");
    }
    if frame["denied"] != 0 {
        eprintln!("Access denied: {} PIDs", frame["denied"]);
    }
    if let Some(cards) = frame["cards"].as_array() {
        for card in cards {
            let busy = card["busy_pct"]
                .as_u64()
                .map_or("-".to_owned(), |v| format!("{v}%"));
            print!(" GPU{}:{busy}", card["index"]);
            if card["errors"] != serde_json::json!([]) {
                eprint!(" {:?}", card["errors"]);
            }
        }
    }
    println!(
        "\n{:<18} {:>9} {:>9} {:>11}  GPU:MiB [process SM %]",
        "USER", "CORES", "HOST %", "VRAM MiB"
    );
    for row in frame["users"].as_array().into_iter().flatten() {
        let mut breakdown = Vec::new();
        for (index, gpu) in row["gpus"].as_object().into_iter().flatten() {
            let sm = match gpu["sm_samples_pct"].as_array() {
                Some(v) if !v.is_empty() => gpu["sm_samples_pct"].to_string(),
                _ => "[N/A]".into(),
            };
            breakdown.push(format!(
                "{}:{:.1}{}",
                index,
                gpu["vram_bytes"].as_f64().unwrap_or_default() / 1048576.,
                sm
            ));
        }
        let name: String = row["name"]
            .as_str()
            .unwrap_or("?")
            .chars()
            .filter(|c| !c.is_control())
            .collect();
        println!(
            "{:<18} {:>9.3} {:>9.3} {:>11.1}  {}{}",
            name,
            row["cpu_cores"].as_f64().unwrap_or_default(),
            row["host_pct"].as_f64().unwrap_or_default(),
            row["vram_bytes"].as_f64().unwrap_or_default() / 1048576.,
            breakdown.join(" "),
            if row["missing_vram"] != 0 {
                " (partial)"
            } else {
                ""
            }
        );
    }
    if let Some(reference) = frame.get("reference") {
        println!("Reference: {reference}");
    }
}

type Failure = Box<dyn Error + Send + Sync>;
fn main() -> Result<(), Failure> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(run())
}
async fn run() -> Result<(), Failure> {
    let mut args = env::args().skip(1);
    let host = args.next().ok_or(USAGE)?;
    if host == "--help" {
        println!("{USAGE}");
        return Ok(());
    }
    if !valid_host(&host) {
        return Err("invalid SSH host".into());
    }
    let (mut interval, mut count, mut json, mut verify) = (2u32, 10u32, false, false);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--interval" => interval = args.next().ok_or(USAGE)?.parse()?,
            "--count" => count = args.next().ok_or(USAGE)?.parse()?,
            "--json" => json = true,
            "--verify" => verify = true,
            _ => return Err(USAGE.into()),
        }
    }
    if !(1..=60).contains(&interval)
        || !(1..=86400).contains(&count)
        || (verify && !(2..=60).contains(&interval))
    {
        return Err(USAGE.into());
    }

    let mut session = Session::open(&host, interval, count, verify).await?;
    for _ in 0..count {
        let (line, frame) = session.next_frame().await?;
        if json {
            println!("{line}")
        } else {
            show(&frame)
        }
    }
    session.finish().await
}
