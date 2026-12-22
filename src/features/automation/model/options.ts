export const labels = {
  image_update_check: 'ui.automation.image_update_check',
  docker_prune: 'ui.automation.docker_prune',
  git_sync: 'ui.automation.git_sync',
  metrics_cleanup: 'ui.automation.metrics_cleanup',
  activity_cleanup: 'ui.automation.activity_cleanup',
  container_exit: 'ui.automation.container_exit',
  container_unhealthy: 'ui.automation.container_unhealthy',
  image_update: 'ui.automation.image_update',
  git_sync_failed: 'ui.automation.git_sync_failed',
  scheduled_job_failed: 'ui.automation.scheduled_job_failed',
  safe_pull_blocked: 'ui.automation.safe_pull_blocked',
} as const
export const jobTypes = [
  'image_update_check',
  'docker_prune',
  'git_sync',
  'metrics_cleanup',
  'activity_cleanup',
] as const
export const events = [
  'container_exit',
  'container_unhealthy',
  'image_update',
  'git_sync_failed',
  'scheduled_job_failed',
  'safe_pull_blocked',
] as const
export const providers: Record<string, string> = {
  webhook: 'Webhook',
  slack: 'Slack',
  discord: 'Discord',
  feishu: 'Feishu',
  dingtalk: 'DingTalk',
  wecom: 'WeCom',
  apprise: 'Apprise',
}
export const intervals: Record<number, string> = { 900: '15m', 3600: '1h', 21600: '6h', 86400: '24h' }
