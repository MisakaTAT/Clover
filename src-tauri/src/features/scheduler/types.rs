use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Clone, PartialEq, Eq, Serialize, Type, sqlx::FromRow)]
pub struct ScheduledJob {
    pub id: String,
    pub name: String,
    pub environment_id: Option<String>,
    pub job_type: String,
    pub interval_secs: u32,
    pub config_json: String,
    pub enabled: bool,
    #[sqlx(skip)]
    pub running: bool,
    pub last_run_at: Option<String>,
    pub last_status: Option<String>,
    pub last_output: Option<String>,
    pub next_run_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Deserialize, Type)]
pub struct CreateScheduledJobInput {
    pub name: String,
    pub environment_id: Option<String>,
    pub job_type: String,
    pub interval_secs: u32,
    pub config_json: String,
    pub enabled: bool,
}

pub type UpdateScheduledJobInput = CreateScheduledJobInput;

#[derive(Serialize, Type)]
pub struct ScheduledJobRunResult {
    pub status: String,
    pub output: String,
    pub last_run_at: String,
    pub next_run_at: Option<String>,
}
