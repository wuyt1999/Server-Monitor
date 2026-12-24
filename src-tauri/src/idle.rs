use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{collections::HashMap, time::Duration};

const GIB: u64 = 1 << 30;
const COOLDOWN: Duration = Duration::from_secs(300);

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub close_to_tray: bool,
    pub enabled: bool,
    pub toast: bool,
    pub floating: bool,
    pub sound: bool,
    pub history: bool,
    pub max_busy: u32,
    pub min_free: u32,
    pub seconds: u32,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            enabled: true,
            toast: true,
            floating: true,
            sound: true,
            history: true,
            max_busy: 5,
            min_free: 8,
            seconds: 30,
        }
    }
}
impl Settings {
    pub fn realtime(self) -> bool {
        self.enabled && (self.toast || self.floating || self.sound)
    }
    pub fn valid(&self) -> bool {
        self.max_busy <= 100
            && (1..=1024).contains(&self.min_free)
            && (5..=3600).contains(&self.seconds)
    }
}

#[derive(Default)]
struct Monitor {
    qualified_since: Option<Duration>,
    armed: bool,
}

/// Each live SSH session owns one tracker. Disconnecting drops all pending timers.
#[derive(Default)]
pub struct Tracker {
    cards: HashMap<String, Monitor>,
    last_sent: HashMap<String, Duration>,
    previous: Option<(Settings, Duration)>,
}
impl Tracker {
    pub fn observe(
        &mut self,
        frame: &mut Value,
        settings: Settings,
        now: Duration,
        interval: u32,
    ) -> Vec<String> {
        let mut alerts = Vec::new();
        self.last_sent
            .retain(|_, t| now.saturating_sub(*t) < COOLDOWN);
        if let Some((old, t)) = self.previous {
            if (old.max_busy, old.min_free, old.seconds)
                != (settings.max_busy, settings.min_free, settings.seconds)
                || now.saturating_sub(t) > Duration::from_secs(u64::from(interval) * 2 + 2)
            {
                self.cards.clear();
            }
        }
        self.previous = Some((settings, now));
        let mut prior = std::mem::take(&mut self.cards);
        let Some(cards) = frame["cards"].as_array_mut() else {
            return alerts;
        };
        for c in cards {
            c["availability"] = Value::from("unknown");
            let (Some(uuid), Some(index), Some(busy), Some(total), Some(free)) = (
                c["uuid"].as_str(),
                c["index"].as_u64(),
                c["busy_pct"].as_u64(),
                c["total_bytes"].as_u64(),
                c["free_bytes"].as_u64(),
            ) else {
                continue;
            };
            if uuid.is_empty() || busy > 100 || total == 0 || free > total {
                continue;
            }
            let mut m = prior.remove(uuid).unwrap_or_default();
            let status =
                if busy > settings.max_busy as u64 || free < u64::from(settings.min_free) * GIB {
                    m.qualified_since = None;
                    m.armed = true;
                    "busy"
                } else if now.saturating_sub(*m.qualified_since.get_or_insert(now))
                    < Duration::from_secs(settings.seconds.into())
                {
                    "checking"
                } else {
                    if (settings.realtime() || settings.history)
                        && m.armed
                        && !self.last_sent.contains_key(uuid)
                    {
                        alerts.push(format!(
                            "GPU {index} · 可用 {:.1} GiB · 利用率 {busy}%",
                            free as f64 / GIB as f64
                        ));
                        self.last_sent.insert(uuid.to_owned(), now);
                    }
                    // A session that starts with available cards should stay quiet.
                    m.armed = false;
                    "idle"
                };
            self.cards.insert(uuid.to_owned(), m);
            c["availability"] = Value::from(status);
        }
        alerts
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn card(id: &str, busy: u32, free: u64) -> Value {
        json!({"uuid":id,"index":0,"total_bytes":24*GIB,"free_bytes":free*GIB,"busy_pct":busy})
    }
    fn sample(t: &mut Tracker, time: u64, busy: u32, free: u64) -> (String, usize) {
        let mut f = json!({"cards":[card("a",busy,free)]});
        let alerts = t.observe(&mut f, Settings::default(), Duration::from_secs(time), 10);
        (
            f["cards"][0]["availability"].as_str().unwrap().into(),
            alerts.len(),
        )
    }
    #[test]
    fn legacy_preferences_and_history_without_realtime() {
        let mut s: Settings = serde_json::from_str(
            r#"{"enabled":false,"closeToTray":false,"maxBusy":7,"minFree":12,"seconds":5}"#,
        )
        .unwrap();
        assert!(!s.realtime() && !s.close_to_tray && s.history);
        assert_eq!(s.max_busy, 7);
        let mut t = Tracker::default();
        for i in [0, 5, 10] {
            let mut f = json!({"cards":[card("a",if i==0{50}else{0},15)]});
            assert_eq!(
                t.observe(&mut f, s, Duration::from_secs(i), 5).len(),
                usize::from(i == 10)
            );
        }
        s.enabled = true;
        for mask in 0..16 {
            s.toast = mask & 1 != 0;
            s.floating = mask & 2 != 0;
            s.sound = mask & 4 != 0;
            s.history = mask & 8 != 0;
            assert_eq!(s.realtime(), mask & 7 != 0);
        }
    }
    #[test]
    fn baseline_then_release_only_once() {
        let mut t = Tracker::default();
        for s in [0, 10, 20, 30] {
            assert_eq!(sample(&mut t, s, 0, 10).1, 0)
        }
        assert_eq!(sample(&mut t, 40, 0, 2).0, "busy");
        assert_eq!(sample(&mut t, 50, 5, 8).0, "checking");
        assert_eq!(sample(&mut t, 60, 6, 8).0, "busy");
        for s in [70, 80, 90] {
            assert_eq!(sample(&mut t, s, 5, 8).1, 0)
        }
        assert_eq!(sample(&mut t, 100, 5, 8), ("idle".into(), 1));
        assert_eq!(sample(&mut t, 110, 0, 10).1, 0);
        sample(&mut t, 120, 100, 10);
        for s in [130, 140, 150, 160] {
            assert_eq!(sample(&mut t, s, 0, 10).1, 0)
        }
    }
    #[test]
    fn unknown_or_interrupted_samples_reset_the_timer() {
        let mut t = Tracker::default();
        sample(&mut t, 0, 90, 12);
        sample(&mut t, 10, 0, 12);
        assert_eq!(sample(&mut t, 50, 0, 12).0, "checking");
        let mut f = json!({"cards":[{"uuid":"a","index":0}]});
        assert!(t
            .observe(&mut f, Settings::default(), Duration::from_secs(60), 10)
            .is_empty());
        assert_eq!(f["cards"][0]["availability"], "unknown");
        assert_eq!(sample(&mut t, 70, 0, 12).0, "checking");
    }
    #[test]
    fn different_cards_rules_and_disabled_alerts() {
        let mut t = Tracker::default();
        let mut settings = Settings {
            seconds: 5,
            ..Default::default()
        };
        let mut f = json!({"cards":[card("x",100,10),card("y",0,20)]});
        t.observe(&mut f, settings, Duration::ZERO, 5);
        f["cards"][0]["busy_pct"] = json!(0);
        t.observe(&mut f, settings, Duration::from_secs(5), 5);
        assert_eq!(
            t.observe(&mut f, settings, Duration::from_secs(10), 5)
                .len(),
            1
        );
        settings.seconds = 10;
        t.observe(&mut f, settings, Duration::from_secs(15), 5);
        assert_eq!(f["cards"][1]["availability"], "checking");
        settings.enabled = false;
        settings.history = false;
        let mut off = Tracker::default();
        for i in [0, 5, 10, 15] {
            f["cards"] = json!([card("x", if i == 0 { 90 } else { 0 }, 12)]);
            assert!(off
                .observe(&mut f, settings, Duration::from_secs(i), 5)
                .is_empty());
        }
        assert_eq!(f["cards"][0]["availability"], "idle");
    }
}
