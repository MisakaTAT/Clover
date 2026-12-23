use crate::utils::metrics::{MAX_SAMPLE_GAP_SECS, trim_metric_window};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};

use super::RuntimeRegistry;
use crate::docker::stats::ContainerStatsPoint;
use crate::features::system::HostSampler;

const MAX_CONTAINERS: usize = 32;

#[derive(Default)]
pub(crate) struct MetricHistory {
    pub(crate) host: tokio::sync::Mutex<HostSampler>,
    containers: Mutex<HashMap<String, VecDeque<ContainerStatsPoint>>>,
}

impl RuntimeRegistry {
    // Capture the session before awaiting I/O. A late response can only update its original session.
    pub(crate) fn metrics_for(&self, env_id: &str) -> Arc<MetricHistory> {
        let mut active = self.metrics.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((id, history)) = active.as_ref()
            && id == env_id
        {
            return history.clone();
        }
        let history = Arc::new(MetricHistory::default());
        *active = Some((env_id.to_owned(), history.clone()));
        history
    }

    pub(crate) fn clear_metric_history(&self, env_id: &str) {
        let mut active = self.metrics.lock().unwrap_or_else(|e| e.into_inner());
        if active.as_ref().is_some_and(|(id, _)| id == env_id) {
            *active = None;
        }
    }
}

impl MetricHistory {
    pub(crate) fn record_container(&self, id: &str, sample: ContainerStatsPoint) -> Vec<ContainerStatsPoint> {
        let mut containers = self.containers.lock().unwrap_or_else(|e| e.into_inner());
        // A delayed response for one container must not expire newer samples for another.
        let cutoff = sample.sampled_at.saturating_sub(MAX_SAMPLE_GAP_SECS);
        containers.retain(|_, points| points.back().is_some_and(|p| p.sampled_at >= cutoff));
        if containers.len() >= MAX_CONTAINERS
            && !containers.contains_key(id)
            && let Some(oldest) = containers
                .iter()
                .min_by_key(|(_, points)| points.back().map(|p| p.sampled_at))
                .map(|(key, _)| key.clone())
        {
            containers.remove(&oldest);
        }
        let samples = containers.entry(id.to_owned()).or_default();
        trim_metric_window(samples, sample.sampled_at, |point| point.sampled_at);
        samples.push_back(sample);
        samples.iter().cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn point(sampled_at: i64) -> ContainerStatsPoint {
        ContainerStatsPoint {
            sampled_at,
            awaiting_delta: false,
            cpu_percent: Some(1.),
            mem_used_bytes: 10,
            mem_percent: 50.,
            rx_per_sec: None,
            tx_per_sec: None,
            blk_read_bytes: 0,
            blk_write_bytes: 0,
        }
    }

    #[test]
    fn container_windows_expire_independently_and_are_bounded() {
        let history = MetricHistory::default();
        history.record_container("old", point(99));
        for id in 1..=MAX_CONTAINERS {
            history.record_container(&id.to_string(), point(100));
        }
        {
            let windows = history.containers.lock().unwrap();
            assert_eq!(windows.len(), MAX_CONTAINERS);
            assert!(!windows.contains_key("old"));
        }
        history.record_container("2", point(104));
        history.record_container("1", point(102));
        assert_eq!(history.record_container("2", point(106)).len(), 3);
        assert_eq!(history.record_container("1", point(113)).len(), 1);
        assert_eq!(history.record_container("2", point(114)).len(), 4);
        assert_eq!(history.containers.lock().unwrap().len(), 2);
    }

    #[test]
    fn late_results_cannot_repopulate_a_replaced_session() {
        let runtime = RuntimeRegistry::default();
        let old = runtime.metrics_for("a");
        let other = runtime.metrics_for("b");
        runtime.clear_metric_history("a");
        assert!(Arc::ptr_eq(&other, &runtime.metrics_for("b")));

        let current = runtime.metrics_for("a");
        old.record_container("api", point(8));
        assert_eq!(current.record_container("api", point(10)).len(), 1);
        runtime.connection_changed("a");
        current.record_container("api", point(11));
        let updated = runtime.metrics_for("a");
        assert_eq!(updated.record_container("api", point(12)).len(), 1);
        runtime.environment_deleted("a");
        assert!(!Arc::ptr_eq(&updated, &runtime.metrics_for("a")));
    }
}
