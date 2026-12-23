CREATE TABLE environments (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK(kind IN ('local', 'ssh', 'tcp_tls')),
    group_name      TEXT,
    tags_json       TEXT NOT NULL DEFAULT '[]',
    config_json     TEXT NOT NULL, -- 公开字段 JSON
    secrets_enc     TEXT,          -- AES-256-GCM 加密的敏感字段 JSON（password/passphrase/client_key）
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- SSH Known Hosts
CREATE TABLE ssh_known_hosts (
    host            TEXT NOT NULL,
    port            INTEGER NOT NULL,
    fingerprint     TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (host, port)
);

-- 受管 Stacks（Compose 编排 + Adopted + AppStore 模板实例 + GitOps）
CREATE TABLE stacks (
    id              TEXT PRIMARY KEY,
    environment_id  TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    source_type     TEXT NOT NULL, -- 'manual' | 'adopted' | 'appstore' | 'git'
    working_dir     TEXT NOT NULL, -- 宿主机目录路径
    compose_file    TEXT NOT NULL DEFAULT 'docker-compose.yml',
    compose_yaml    TEXT NOT NULL, -- 最近一次保存/同步的 YAML 快照
    env_enc         TEXT,          -- AES-256-GCM 加密的 .env 键值 JSON
    source_meta_json TEXT,         -- AppStore(source_id/app_key/version) 或 Git(repo/branch/path/commit)
    status          TEXT NOT NULL DEFAULT 'unknown',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    UNIQUE (environment_id, name)
);

-- 私有镜像仓库凭据
CREATE TABLE registries (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    server_address  TEXT NOT NULL UNIQUE, -- 如 ghcr.io, registry.cn-hangzhou.aliyuncs.com
    username        TEXT NOT NULL,
    password_enc    TEXT NOT NULL,        -- AES-256-GCM
    is_default      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- 端口转发规则
CREATE TABLE port_forward_rules (
    id              TEXT PRIMARY KEY,
    environment_id  TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
    rule_json       TEXT NOT NULL,
    auto_start      INTEGER NOT NULL DEFAULT 0,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- 应用商店设置与全局键值配置
CREATE TABLE kv_settings (
    key             TEXT PRIMARY KEY,
    value_json      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);

-- 操作审计日志
CREATE TABLE activity_logs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    environment_id  TEXT,
    actor           TEXT NOT NULL DEFAULT 'local',
    resource_type   TEXT NOT NULL, -- 'environment' | 'stack' | 'container' | 'image' | ...
    resource_id     TEXT,
    action          TEXT NOT NULL,
    status          TEXT NOT NULL, -- 'ok' | 'error'
    detail          TEXT,
    created_at      TEXT NOT NULL
);
CREATE INDEX idx_activity_env_time ON activity_logs(environment_id, created_at DESC);

CREATE INDEX idx_activity_time ON activity_logs(created_at DESC, id DESC);

-- 轻量环形监控采样（支撑 Dashboard & 容器趋势图）
CREATE TABLE metric_samples (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    environment_id  TEXT NOT NULL,
    container_id    TEXT,          -- NULL 表示宿主机级采样
    cpu_percent     REAL NOT NULL,
    mem_used_bytes  INTEGER NOT NULL,
    mem_limit_bytes INTEGER NOT NULL,
    net_rx_bytes    INTEGER NOT NULL DEFAULT 0,
    net_tx_bytes    INTEGER NOT NULL DEFAULT 0,
    blk_read_bytes  INTEGER NOT NULL DEFAULT 0,
    blk_write_bytes INTEGER NOT NULL DEFAULT 0,
    sampled_at      INTEGER NOT NULL -- Unix seconds
);
CREATE INDEX idx_metrics_lookup ON metric_samples(environment_id, container_id, sampled_at DESC);

CREATE TABLE git_repositories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    default_branch TEXT NOT NULL DEFAULT 'main',
    auth_type TEXT NOT NULL DEFAULT 'none',
    username TEXT,
    secret_enc TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE git_stack_bindings (
    stack_id TEXT PRIMARY KEY REFERENCES stacks(id) ON DELETE CASCADE,
    repository_id TEXT NOT NULL REFERENCES git_repositories(id) ON DELETE RESTRICT,
    branch TEXT NOT NULL,
    compose_path TEXT NOT NULL,
    env_path TEXT,
    auto_sync_interval_secs INTEGER,
    last_commit_sha TEXT,
    last_sync_at TEXT,
    last_sync_status TEXT,
    last_sync_error TEXT,
    updated_at TEXT NOT NULL
);

CREATE TABLE vulnerability_scans (
    id TEXT PRIMARY KEY,
    environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
    image_ref TEXT NOT NULL,
    image_digest TEXT,
    scanner TEXT NOT NULL,
    status TEXT NOT NULL,
    critical_count INTEGER NOT NULL DEFAULT 0,
    high_count INTEGER NOT NULL DEFAULT 0,
    medium_count INTEGER NOT NULL DEFAULT 0,
    low_count INTEGER NOT NULL DEFAULT 0,
    unknown_count INTEGER NOT NULL DEFAULT 0,
    findings_json TEXT NOT NULL DEFAULT '[]',
    error_detail TEXT,
    scanned_at TEXT NOT NULL
);
CREATE INDEX idx_vuln_scans_env_image ON vulnerability_scans(environment_id, image_digest, status, scanned_at DESC);

CREATE TABLE security_policies (
    environment_id TEXT PRIMARY KEY REFERENCES environments(id) ON DELETE CASCADE,
    safe_pull_enabled INTEGER NOT NULL DEFAULT 0,
    block_severity TEXT NOT NULL DEFAULT 'critical',
    max_critical INTEGER NOT NULL DEFAULT 0,
    max_high INTEGER,
    preferred_scanner TEXT NOT NULL DEFAULT 'auto',
    ignore_unfixed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE scheduled_jobs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    environment_id TEXT REFERENCES environments(id) ON DELETE CASCADE,
    job_type TEXT NOT NULL CHECK(job_type IN ('image_update_check','docker_prune','git_sync','metrics_cleanup','activity_cleanup')),
    interval_secs INTEGER NOT NULL CHECK(interval_secs > 0),
    config_json TEXT NOT NULL DEFAULT '{}',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    last_status TEXT,
    last_output TEXT,
    next_run_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX scheduled_jobs_due ON scheduled_jobs(enabled, next_run_at);

CREATE TABLE notification_channels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    provider TEXT NOT NULL CHECK(provider IN ('webhook','slack','discord','feishu','dingtalk','wecom','apprise')),
    endpoint_enc TEXT NOT NULL,
    events_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
