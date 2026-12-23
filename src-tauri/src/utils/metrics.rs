use std::collections::VecDeque;

pub(crate) const METRIC_WINDOW_SECS: i64 = 60;
pub(crate) const MAX_SAMPLE_GAP_SECS: i64 = 10;

// Keep both ends of the time window. Same-second refreshes replace the last point,
// so even repeated manual refreshes can never retain more than one point per second.
pub(crate) fn trim_metric_window<T>(samples: &mut VecDeque<T>, now: i64, timestamp: impl Fn(&T) -> i64) {
    if let Some(last) = samples.back() {
        match now.saturating_sub(timestamp(last)) {
            0 => {
                samples.pop_back();
            }
            1..=MAX_SAMPLE_GAP_SECS => {}
            _ => samples.clear(),
        }
    }
    let start = now.saturating_sub(METRIC_WINDOW_SECS);
    while samples.front().is_some_and(|point| timestamp(point) < start) {
        samples.pop_front();
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct NetworkCounters {
    pub at_ms: i64,
    pub rx: u64,
    pub tx: u64,
}

impl NetworkCounters {
    pub fn rates_since(self, previous: Self) -> Option<(f64, f64)> {
        let elapsed = self.at_ms.checked_sub(previous.at_ms)?;
        if !(1..=MAX_SAMPLE_GAP_SECS * 1000).contains(&elapsed) {
            return None;
        }
        let seconds = elapsed as f64 / 1000.;
        Some((
            self.rx.checked_sub(previous.rx)? as f64 / seconds,
            self.tx.checked_sub(previous.tx)? as f64 / seconds,
        ))
    }
}
