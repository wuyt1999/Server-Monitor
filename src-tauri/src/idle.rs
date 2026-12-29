use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    time::Duration,
};

const GIB: u64 = 1 << 30;
const MAX_WINDOW: u32 = 300;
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
    pub status_window: u32,
    pub idle_busy: u32,
    pub idle_memory: u32,
    pub low_busy: u32,
    pub low_memory: u32,
    pub alert_window: u32,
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
            status_window: 30,
            idle_busy: 10,
            idle_memory: 15,
            low_busy: 30,
            low_memory: 30,
            // Keep existing notification rules based on individual samples.
            alert_window: 0,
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
        (1..=MAX_WINDOW).contains(&self.status_window)
            && self.idle_busy <= self.low_busy
            && self.low_busy <= 100
            && self.idle_memory <= self.low_memory
            && self.low_memory <= 100
            && self.alert_window <= MAX_WINDOW
            && self.max_busy <= 100
            && (1..=1024).contains(&self.min_free)
            && (5..=3600).contains(&self.seconds)
    }
}

#[derive(Default)]
struct Monitor {
    readings: VecDeque<(Duration, u64)>,
    qualified_since: Option<Duration>,
    armed: bool,
}

impl Monitor {
    fn record(&mut self, now: Duration, busy: u64) {
        // Keep a bounded time history so editing either rule never discards the other.
        while self
            .readings
            .front()
            .is_some_and(|(t, _)| now.saturating_sub(*t) >= Duration::from_secs(MAX_WINDOW.into()))
        {
            self.readings.pop_front();
        }
        self.readings.push_back((now, busy));
    }

    fn average(&self, now: Duration, seconds: u32) -> f64 {
        let span = Duration::from_secs(seconds.into());
        let mut sum = 0;
        let mut count = 0;
        for &(t, v) in self.readings.iter().rev() {
            if count > 0 && now.saturating_sub(t) >= span {
                break;
            }
            sum += v;
            count += 1;
        }
        sum as f64 / f64::from(count)
    }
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
            if now.saturating_sub(t) > Duration::from_secs(u64::from(interval) * 2 + 2) {
                self.cards.clear();
            } else if (old.max_busy, old.min_free, old.seconds, old.alert_window)
                != (
                    settings.max_busy,
                    settings.min_free,
                    settings.seconds,
                    settings.alert_window,
                )
            {
                for monitor in self.cards.values_mut() {
                    monitor.qualified_since = None;
                    monitor.armed = false;
                }
            }
        }
        self.previous = Some((settings, now));
        let mut prior = std::mem::take(&mut self.cards);
        let Some(cards) = frame["cards"].as_array_mut() else {
            return alerts;
        };
        for c in cards {
            c["availability"] = Value::from("unknown");
            c["avg_busy_pct"] = Value::Null;
            c["memory_pct"] = Value::Null;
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
            let used = c["used_bytes"].as_u64().unwrap_or(total - free);
            if used > total {
                continue;
            }
            m.record(now, busy);
            let average = m.average(now, settings.status_window);
            let memory = used as f64 * 100.0 / total as f64;
            let status = if average <= f64::from(settings.idle_busy)
                && memory <= f64::from(settings.idle_memory)
            {
                "idle"
            } else if average <= f64::from(settings.low_busy)
                && memory <= f64::from(settings.low_memory)
            {
                "low"
            } else {
                "busy"
            };

            let alert_busy = m.average(now, settings.alert_window);
            if alert_busy > f64::from(settings.max_busy)
                || free < u64::from(settings.min_free) * GIB
            {
                m.qualified_since = None;
                m.armed = true;
            } else if m.armed
                && now.saturating_sub(*m.qualified_since.get_or_insert(now))
                    >= Duration::from_secs(settings.seconds.into())
            {
                if (settings.realtime() || settings.history) && !self.last_sent.contains_key(uuid) {
                    let metric = if settings.alert_window == 0 {
                        "利用率".to_string()
                    } else {
                        format!("{} 秒平均利用率", settings.alert_window)
                    };
                    alerts.push(format!(
                        "GPU {index} · 可用 {:.1} GiB · {metric} {alert_busy:.1}%",
                        free as f64 / GIB as f64
                    ));
                    self.last_sent.insert(uuid.to_owned(), now);
                }
                m.armed = false;
            }
            self.cards.insert(uuid.to_owned(), m);
            c["avg_busy_pct"] = Value::from(average);
            c["memory_pct"] = Value::from(memory);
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
    fn status_uses_per_card_average_and_relative_memory() {
        let mut tracker = Tracker::default();
        let mut frame = json!({"cards":[card("a",8,22),card("b",8,18),card("c",0,8)]});
        frame["cards"][0]["free_bytes"] = json!(218 * GIB / 10);
        for time in 0..10 {
            tracker.observe(
                &mut frame,
                Settings::default(),
                Duration::from_secs(time),
                1,
            );
        }
        assert_eq!(frame["cards"][0]["availability"], "idle");
        assert_eq!(frame["cards"][1]["availability"], "low");
        assert_eq!(frame["cards"][2]["availability"], "busy");
        frame["cards"][0]["busy_pct"] = json!(30);
        tracker.observe(&mut frame, Settings::default(), Duration::from_secs(10), 1);
        assert_eq!(frame["cards"][0]["avg_busy_pct"], 10.0);
        assert_eq!(frame["cards"][0]["availability"], "idle");
        let settings = Settings {
            status_window: 1,
            ..Default::default()
        };
        tracker.observe(&mut frame, settings, Duration::from_secs(11), 1);
        assert_eq!(frame["cards"][0]["availability"], "low");
        assert_eq!(frame["cards"][1]["avg_busy_pct"], 8.0);
        let custom = Settings {
            idle_memory: 25,
            low_busy: 29,
            ..settings
        };
        tracker.observe(&mut frame, custom, Duration::from_secs(12), 1);
        assert_eq!(frame["cards"][0]["availability"], "busy");
        assert_eq!(frame["cards"][1]["availability"], "idle");
    }
    #[test]
    fn notification_window_and_status_rules_are_independent() {
        let mut tracker = Tracker::default();
        let mut s = Settings {
            seconds: 5,
            alert_window: 10,
            ..Default::default()
        };
        let mut frame = json!({"cards":[card("a",20,22)]});
        for time in [0, 5, 10, 15] {
            if time == 5 {
                frame["cards"][0]["busy_pct"] = json!(0);
            }
            if time == 15 {
                s.idle_busy = 1;
            }
            let alerts = tracker.observe(&mut frame, s, Duration::from_secs(time), 5);
            assert_eq!(alerts.len(), usize::from(time == 15));
        }
        assert_eq!(frame["cards"][0]["availability"], "low");
        s.max_busy = 50;
        assert!(tracker
            .observe(&mut frame, s, Duration::from_secs(20), 5)
            .is_empty());
        assert_eq!(frame["cards"][0]["avg_busy_pct"], 4.0);
    }
    #[test]
    fn settings_validate_nested_thresholds_and_old_preferences() {
        let s: Settings =
            serde_json::from_str(r#"{"seconds":60,"minFree":8,"maxBusy":5}"#).unwrap();
        assert!(s.valid());
        assert_eq!(
            (
                s.idle_busy,
                s.idle_memory,
                s.low_busy,
                s.low_memory,
                s.status_window,
                s.alert_window,
                s.seconds
            ),
            (10, 15, 30, 30, 30, 0, 60)
        );
        for invalid in [
            Settings { idle_busy: 31, ..s },
            Settings {
                idle_memory: 31,
                ..s
            },
            Settings {
                low_memory: 101,
                ..s
            },
            Settings {
                status_window: 0,
                ..s
            },
            Settings {
                alert_window: 301,
                ..s
            },
        ] {
            assert!(!invalid.valid());
        }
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
        assert_eq!(sample(&mut t, 50, 5, 8).0, "busy");
        assert_eq!(sample(&mut t, 60, 6, 8).0, "busy");
        for s in [70, 80, 90] {
            assert_eq!(sample(&mut t, s, 5, 8).1, 0)
        }
        assert_eq!(sample(&mut t, 100, 5, 8), ("busy".into(), 1));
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
        assert_eq!(sample(&mut t, 50, 0, 22).0, "idle");
        let mut f = json!({"cards":[{"uuid":"a","index":0}]});
        assert!(t
            .observe(&mut f, Settings::default(), Duration::from_secs(60), 10)
            .is_empty());
        assert_eq!(f["cards"][0]["availability"], "unknown");
        assert_eq!(sample(&mut t, 70, 0, 22).0, "idle");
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
        assert_eq!(f["cards"][1]["availability"], "low");
        settings.enabled = false;
        settings.history = false;
        let mut off = Tracker::default();
        for i in [0, 5, 10, 15] {
            f["cards"] = json!([card("x", if i == 0 { 90 } else { 0 }, 22)]);
            assert!(off
                .observe(&mut f, settings, Duration::from_secs(i), 5)
                .is_empty());
        }
        assert_eq!(f["cards"][0]["availability"], "low");
    }
}
