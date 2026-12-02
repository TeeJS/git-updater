//! The decisions the tray program makes, with no Windows calls, so they can be tested.
//! Everything about schedules, checks and updates stays in the app; the tray only knows
//! "start git-updater at this time".

/// What the app wrote for the tray (src/trayagent.js writes it, one key=value per line).
#[derive(Debug, Default, PartialEq)]
pub struct State {
    pub app: String,
    pub launcher: String,
    pub version: String,
    pub tooltip: String,
    /// The app's process id while it runs, 0 otherwise.
    pub pid: u32,
    /// When the next scheduled run is due, Unix milliseconds. 0: nothing scheduled.
    pub due: u64,
}

pub fn parse_state(text: &str) -> State {
    let mut s = State::default();
    for line in text.trim_start_matches('\u{feff}').lines() {
        let Some((key, value)) = line.split_once('=') else { continue };
        match key {
            "app" => s.app = value.to_string(),
            "launcher" => s.launcher = value.to_string(),
            "version" => s.version = value.to_string(),
            "tooltip" => s.tooltip = value.to_string(),
            "pid" => s.pid = value.parse().unwrap_or(0),
            "due" => s.due = value.parse().unwrap_or(0),
            _ => {}
        }
    }
    s
}

/// A run that did not move the due time on (the app crashed, say) is not retried sooner.
pub const RETRY_MS: u64 = 60 * 60 * 1000;

#[derive(Default)]
pub struct Fired {
    due: u64,
    at: u64,
}

impl Fired {
    /// Should the app be started for its schedule now? Records the answer when it is yes.
    pub fn should_start(&mut self, due: u64, now: u64) -> bool {
        if due == 0 || now < due {
            return false;
        }
        if self.due == due && now.saturating_sub(self.at) < RETRY_MS {
            return false;
        }
        self.due = due;
        self.at = now;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_state_file() {
        let s = parse_state("\u{feff}app=C:\\a b\\app-1\\git-updater.exe\r\nlauncher=C:\\a b\\git-updater.exe\r\nversion=1.2.3\r\ntooltip=git-updater: 2 updates = ready\r\npid=42\r\ndue=1000\r\nunknown=1\r\nnonsense\r\n");
        assert_eq!(s.app, "C:\\a b\\app-1\\git-updater.exe");
        assert_eq!(s.launcher, "C:\\a b\\git-updater.exe");
        assert_eq!(s.version, "1.2.3");
        assert_eq!(s.tooltip, "git-updater: 2 updates = ready");
        assert_eq!((s.pid, s.due), (42, 1000));
        assert_eq!(parse_state("pid=x\ndue=-4"), State::default());
    }

    #[test]
    fn starts_when_due_and_not_again_for_the_same_time_within_an_hour() {
        let mut f = Fired::default();
        assert!(!f.should_start(0, 5_000), "nothing scheduled");
        assert!(!f.should_start(10_000, 9_999), "not yet");
        assert!(f.should_start(10_000, 10_000));
        assert!(!f.should_start(10_000, 40_000), "same due time, just tried");
        assert!(f.should_start(10_000, 10_000 + RETRY_MS), "an hour later it tries again");
        assert!(f.should_start(20_000, 10_000 + RETRY_MS + 1), "a new due time starts at once");
    }
}
