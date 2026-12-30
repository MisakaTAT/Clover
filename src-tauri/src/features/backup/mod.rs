pub(crate) mod commands;
pub(crate) mod types;

use super::{
    activity, appstore, appstore::types::AppstoreSettings, docker_events, environments, network_settings,
    notifications, port_forward, registries, scheduler,
};
use crate::{
    AppError, AppResult, AppState,
    config::app_settings,
    crypto::{decrypt_string, derive_key_pbkdf2_sha256, encrypt_string},
    db,
};
use BackupCategory as Category;
use aes_gcm::{Aes128Gcm, Key, aead::Generate};
use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use sqlx::SqliteConnection;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::BufReader,
    path::Path,
};
use tempfile::NamedTempFile;
use types::*;
use uuid::Uuid;

const FORMAT: &str = "clover-backup";
const KDF: &str = "pbkdf2-hmac-sha256";
const ITERATIONS: u32 = 200_000;
const NETWORK: &str = "network_settings";
const STORE: &str = "appstore_settings";

fn invalid() -> AppError {
    AppError::validation("backup.invalid_file")
}

fn network_parts(saved: &SavedNetwork) -> (network_settings::NetworkSettings, network_settings::ProxyPasswords) {
    use network_settings::{ModuleProxySettings, NetworkSettings, ProxyPasswords};
    let module = |proxy: &Proxy<network_settings::ModuleProxyMode>| ModuleProxySettings {
        mode: proxy.mode,
        url: proxy.url.clone(),
        username: proxy.username.clone(),
        has_password: proxy.password.is_some(),
    };
    (
        NetworkSettings {
            mode: saved.global.mode,
            url: saved.global.url.clone(),
            no_proxy: saved.no_proxy.clone(),
            username: saved.global.username.clone(),
            has_password: saved.global.password.is_some(),
            registries: module(&saved.registries),
            appstore: module(&saved.appstore),
            app_update: module(&saved.app_update),
            gitops: module(&saved.gitops),
            notifications: module(&saved.notifications),
        },
        ProxyPasswords {
            global: saved.global.password.clone(),
            registries: saved.registries.password.clone(),
            appstore: saved.appstore.password.clone(),
            app_update: saved.app_update.password.clone(),
            gitops: saved.gitops.password.clone(),
            notifications: saved.notifications.password.clone(),
        },
    )
}

fn write_backup(input: ExportBackupInput, data: Payload) -> AppResult<ExportBackupResult> {
    let salt: [u8; 16] = Key::<Aes128Gcm>::generate().into();
    let key = derive_key_pbkdf2_sha256(input.passphrase.as_bytes(), &salt, ITERATIONS);
    let envelope = Envelope {
        format: FORMAT.into(),
        version: 1,
        kdf: KDF.into(),
        iterations: ITERATIONS,
        salt: BASE64.encode(salt),
        payload: encrypt_string(&key, &serde_json::to_string(&data)?)?,
    };
    let path = Path::new(&input.file_path);
    let parent = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let mut file = NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.as_file().set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    serde_json::to_writer(&mut file, &envelope)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|error| error.error)?;
    Ok(ExportBackupResult {
        exported: data.counts().map(|(_, count)| count).sum(),
    })
}

async fn read_backup(file_path: String, passphrase: String) -> AppResult<Payload> {
    tokio::task::spawn_blocking(move || {
        if !fs::metadata(&file_path)?.is_file() {
            return Err(invalid());
        }
        let reader = BufReader::new(File::open(file_path)?);
        let envelope: Envelope = serde_json::from_reader(reader).map_err(|_| invalid())?;
        if envelope.format != FORMAT
            || envelope.version != 1
            || envelope.kdf != KDF
            || envelope.iterations != ITERATIONS
        {
            return Err(invalid());
        }
        let salt = BASE64.decode(envelope.salt).map_err(|_| invalid())?;
        if salt.len() != 16 || BASE64.decode(&envelope.payload).map_err(|_| invalid())?.len() < 28 {
            return Err(invalid());
        }
        let key = derive_key_pbkdf2_sha256(passphrase.as_bytes(), &salt, envelope.iterations);
        let json = decrypt_string(&key, &envelope.payload).map_err(|_| AppError::auth("backup.invalid_passphrase"))?;
        let data: Payload = serde_json::from_str(&json).map_err(|_| invalid())?;
        if data.counts().next().is_none() {
            return Err(invalid());
        }
        Ok(data)
    })
    .await?
}

impl<M> Proxy<M> {
    fn convert(&mut self, key: &[u8; 32], exporting: bool) -> AppResult<()> {
        if exporting {
            self.password = self.password_enc.take().map(|s| decrypt_string(key, &s)).transpose()?;
        } else {
            self.password_enc = self.password.take().map(|s| encrypt_string(key, &s)).transpose()?;
        }
        Ok(())
    }
}

impl SavedNetwork {
    fn convert(&mut self, key: &[u8; 32], exporting: bool) -> AppResult<()> {
        self.global.convert(key, exporting)?;
        for proxy in [
            &mut self.registries,
            &mut self.appstore,
            &mut self.app_update,
            &mut self.gitops,
            &mut self.notifications,
        ] {
            proxy.convert(key, exporting)?;
        }
        Ok(())
    }
}

impl Payload {
    fn counts(&self) -> impl Iterator<Item = (Category, u32)> + use<> {
        [
            (Category::Environments, self.environments.as_ref().map(Vec::len)),
            (Category::Registries, self.registries.as_ref().map(Vec::len)),
            (Category::GitRepositories, self.git_repositories.as_ref().map(Vec::len)),
            (
                Category::NotificationChannels,
                self.notification_channels.as_ref().map(Vec::len),
            ),
            (Category::ScheduledJobs, self.scheduled_jobs.as_ref().map(Vec::len)),
            (Category::NetworkSettings, self.network_settings.as_ref().map(|_| 1)),
            (Category::AppstoreSources, self.appstore_sources.as_ref().map(Vec::len)),
            (Category::KnownHosts, self.known_hosts.as_ref().map(Vec::len)),
            (Category::Preferences, self.preferences.as_ref().map(|_| 1)),
        ]
        .into_iter()
        .filter_map(|(category, count)| count.map(|n| (category, n as u32)))
    }
}

async fn store_settings(conn: &mut SqliteConnection) -> AppResult<AppstoreSettings> {
    Ok(db::kv::get(conn, STORE)
        .await?
        .map(serde_json::from_value)
        .transpose()?
        .unwrap_or_else(appstore::default_appstore_settings))
}

async fn collect(ctx: &AppState, input: &mut ExportBackupInput) -> AppResult<Payload> {
    if input.passphrase.chars().count() < 8 {
        return Err(AppError::validation("backup.passphrase_too_short"));
    }
    if input.categories.is_empty() {
        return Err(invalid());
    }
    let mut data = Payload::default();
    let selected = |category| input.categories.contains(&category);
    let mut tx = ctx.db.begin().await?;
    if selected(Category::Environments) {
        let mut environments = Vec::new();
        for row in db::environments::list(&mut *tx).await? {
            environments.push(SavedEnvironment {
                host_os: row.host_os(),
                sort_order: row.sort_order,
                environment: row.decode(Some(ctx.secrets.as_ref()))?,
            });
        }
        data.environments = Some(environments);
    }
    if selected(Category::Registries) {
        let mut rows: Vec<SavedRegistry> =
            sqlx::query_as("SELECT name,server_address,username,password_enc AS password,is_default FROM registries")
                .fetch_all(&mut *tx)
                .await?;
        for row in &mut rows {
            row.password = decrypt_string(&ctx.secrets.master_key()?, &row.password)?;
        }
        data.registries = Some(rows);
    }
    if selected(Category::GitRepositories) {
        let mut rows: Vec<SavedRepository> = sqlx::query_as(
            "SELECT name,url,default_branch,auth_type,username,secret_enc AS secret FROM git_repositories",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in &mut rows {
            // Preserve both legacy secrets and the complete SSH key/passphrase envelope.
            if let Some(value) = &mut row.secret {
                *value = decrypt_string(&ctx.secrets.master_key()?, value)?;
            }
        }
        data.git_repositories = Some(rows);
    }
    if selected(Category::NotificationChannels) {
        let mut rows: Vec<SavedChannel> = sqlx::query_as(
            "SELECT name,provider,endpoint_enc AS endpoint,events_json AS events,enabled FROM notification_channels",
        )
        .fetch_all(&mut *tx)
        .await?;
        for row in &mut rows {
            row.endpoint = decrypt_string(&ctx.secrets.master_key()?, &row.endpoint)?;
        }
        data.notification_channels = Some(rows);
    }
    if selected(Category::ScheduledJobs) {
        data.scheduled_jobs = Some(
            sqlx::query_as(
                "SELECT j.name,j.environment_id,e.name AS environment_name,j.job_type,j.interval_secs,j.config_json,j.enabled
                 FROM scheduled_jobs j LEFT JOIN environments e ON j.environment_id=e.id ORDER BY j.id",
            )
            .fetch_all(&mut *tx)
            .await?,
        );
    }
    if selected(Category::NetworkSettings) {
        let raw = db::kv::get(&mut *tx, NETWORK).await?.unwrap_or(serde_json::to_value(
            super::network_settings::NetworkSettings::default(),
        )?);
        let mut network: SavedNetwork = serde_json::from_value(raw)?;
        network.convert(&ctx.secrets.master_key()?, true)?;
        data.network_settings = Some(network);
    }
    if selected(Category::AppstoreSources) {
        data.appstore_sources = Some(store_settings(&mut tx).await?.sources);
    }
    if selected(Category::KnownHosts) {
        data.known_hosts = Some(
            sqlx::query_as("SELECT host,port,fingerprint FROM ssh_known_hosts")
                .fetch_all(&mut *tx)
                .await?,
        );
    }
    if selected(Category::Preferences) {
        data.preferences = Some(Preferences {
            desktop_settings: app_settings::snapshot(&ctx.data_dir)?,
            frontend_preferences: std::mem::take(&mut input.frontend_preferences),
        });
    }
    tx.commit().await?;
    Ok(data)
}

async fn export_config_backup(ctx: &AppState, mut input: ExportBackupInput) -> AppResult<ExportBackupResult> {
    activity::audited(ctx, None, "backup", None, "export", async {
        let data = collect(ctx, &mut input).await?;
        tokio::task::spawn_blocking(move || write_backup(input, data)).await?
    })
    .await
}

// Preview and import share one conflict decision per row. Preview makes no writes.
struct Restore {
    preview: BackupPreview,
    result: BackupImportResult,
    strategy: Option<BackupConflictStrategy>,
    affected_envs: Vec<String>,
    network_saved: bool,
    overwritten: Vec<(String, bool, Vec<db::port_forwards::PortForwardRule>)>,
    restore_desktop: Option<serde_json::Value>,
}

impl Restore {
    fn accepts(&mut self, category: Category, conflict: bool) -> bool {
        if conflict {
            self.preview
                .categories
                .iter_mut()
                .find(|c| c.category == category)
                .unwrap()
                .conflicts += 1;
        }
        let Some(strategy) = self.strategy else {
            return false;
        };
        if conflict && strategy == BackupConflictStrategy::Skip {
            self.result.skipped += 1;
            return false;
        }
        if !self.result.imported_categories.contains(&category) {
            self.result.imported_categories.push(category);
        }
        self.result.imported += 1;
        true
    }

    async fn apply(
        ctx: &AppState,
        data: Payload,
        categories: &[Category],
        strategy: Option<BackupConflictStrategy>,
    ) -> AppResult<Self> {
        let preview = BackupPreview {
            categories: data
                .counts()
                .map(|(category, total)| BackupCategoryPreview {
                    category,
                    total,
                    conflicts: 0,
                    unavailable: 0,
                })
                .collect(),
        };
        let mut restore = Self {
            preview,
            result: Default::default(),
            strategy,
            affected_envs: Vec::new(),
            network_saved: false,
            overwritten: Vec::new(),
            restore_desktop: None,
        };
        let importing_sources =
            strategy.is_some() && categories.contains(&Category::AppstoreSources) && data.appstore_sources.is_some();
        let _sync;
        let _write;
        if importing_sources {
            _sync = ctx.runtime.appstore_sync.lock().await;
            _write = ctx.runtime.appstore_files.write().await;
        }
        let _forward_changes;
        if strategy == Some(BackupConflictStrategy::Overwrite)
            && categories.contains(&Category::Environments)
            && data.environments.is_some()
        {
            _forward_changes = ctx.runtime.forward_changes.lock().await;
        }
        let mut tx = if strategy.is_some() {
            ctx.db.begin_with("BEGIN IMMEDIATE").await?
        } else {
            ctx.db.begin().await?
        };
        restore.merge(ctx, &mut tx, data, categories).await?;
        // The destination ID may be resolved by name inside merge. Never wait on a
        // deployment or a host probe while holding SQLite's write transaction.
        let mut guards = Vec::new();
        for (id, _, _) in &restore.overwritten {
            for locks in [&ctx.runtime.deployments, &ctx.runtime.sessions] {
                let guard = locks
                    .get(id)
                    .try_lock_owned()
                    .map_err(|_| AppError::conflict("backup.environment_busy"))?;
                guards.push(guard);
            }
        }
        for (id, _, _) in &restore.overwritten {
            ctx.runtime.image_changes.clear_environment(&mut tx, id).await?;
        }
        let previous = restore
            .restore_desktop
            .take()
            .map(|settings| app_settings::restore(&ctx.data_dir, settings))
            .transpose()?;
        if let Err(error) = tx.commit().await {
            if let Some(settings) = previous {
                settings.rollback(&ctx.data_dir)?;
            }
            return Err(error.into());
        }
        if importing_sources {
            ctx.runtime.invalidate_appstore_apps(None);
        }
        for id in &restore.affected_envs {
            ctx.ssh_pool.invalidate_environment(id);
            ctx.transports.invalidate(id);
            ctx.runtime.invalidate_container_summaries(id);
        }
        if restore.network_saved {
            ctx.runtime.invalidate_http_clients().await;
        }
        for (id, _, _) in &restore.overwritten {
            restore.result.overwritten_env_ids.push(id.clone());
            ctx.runtime.connection_changed(id);
            docker_events::release(ctx, id, docker_events::Consumer::All);
        }
        for (_, is_ssh, rules) in restore.overwritten.drain(..) {
            port_forward::environment_changed(ctx, rules, is_ssh).await?;
        }
        Ok(restore)
    }

    async fn merge(
        &mut self,
        ctx: &AppState,
        conn: &mut SqliteConnection,
        data: Payload,
        categories: &[Category],
    ) -> AppResult<()> {
        let selected = |category| categories.contains(&category);
        let mut remapped = HashMap::new();
        let now = db::now();
        if selected(Category::Environments) {
            // Match against the original destination, preserving duplicate names in a fresh DB.
            let mut existing: Vec<(String, String, String)> =
                sqlx::query_as("SELECT id,name,kind FROM environments ORDER BY sort_order,id")
                    .fetch_all(&mut *conn)
                    .await?;
            for saved in data.environments.unwrap_or_default() {
                let mut env = saved.environment;
                let mut input = environments::types::EnvironmentInput {
                    name: env.name,
                    group_name: env.group_name,
                    tags: env.tags,
                    connection: env.connection,
                };
                environments::validate(&mut input, None).map_err(|_| invalid())?;
                env.name = input.name.trim().into();
                env.group_name = input.group_name;
                env.tags = input.tags;
                env.connection = input.connection;
                let found = existing
                    .iter()
                    .position(|(id, _, _)| id == &env.id)
                    .or_else(|| existing.iter().position(|(_, name, _)| name == &env.name))
                    .map(|index| existing.remove(index));
                let id = found
                    .as_ref()
                    .map(|(id, _, _)| id.clone())
                    .unwrap_or_else(|| Uuid::new_v4().to_string());
                remapped.insert(env.id.clone(), id.clone());
                if !self.accepts(Category::Environments, found.is_some()) {
                    continue;
                }
                env.id = id.clone();
                env.updated_at = now.clone();
                let row = db::environments::EnvironmentRow::encode(env, saved.sort_order, ctx.secrets.as_ref())?;
                if let Some((_, _, kind)) = found {
                    if kind != row.kind {
                        return Err(AppError::validation("environment.kind_locked"));
                    }
                    let rules = db::port_forwards::list(&mut *conn, &id).await?;
                    self.overwritten.push((id.clone(), kind == "ssh", rules));
                    db::environments::update(&mut *conn, &row).await?;
                } else {
                    db::environments::insert(&mut *conn, &row).await?;
                }
                db::environments::set_host_os(&mut *conn, &id, saved.host_os.as_ref()).await?;
                self.affected_envs.push(id);
            }
        }
        if selected(Category::ScheduledJobs) {
            self.jobs(conn, data.scheduled_jobs.unwrap_or_default(), remapped)
                .await?;
        }
        if selected(Category::Registries)
            && let Some(entries) = data.registries
        {
            let mut by_host = HashMap::new();
            for row in db::registries::list(&mut *conn).await? {
                let (host, _) = registries::normalize_address(&row.server_address)?;
                by_host.insert(host, row.id);
            }
            for entry in entries {
                let (host, display) = registries::normalize_address(&entry.server_address).map_err(|_| invalid())?;
                let name = entry.name.trim();
                let username = entry.username.trim();
                if name.is_empty() || username.is_empty() || username.contains(':') || entry.password.is_empty() {
                    return Err(invalid());
                }
                let existing = by_host.contains_key(&host);
                let id = by_host.entry(host).or_insert_with(|| Uuid::new_v4().to_string());
                if !self.accepts(Category::Registries, existing) {
                    continue;
                }
                let mut is_default = entry.is_default;
                if is_default {
                    if self.strategy == Some(BackupConflictStrategy::Overwrite) {
                        db::registries::clear_default(&mut *conn).await?;
                    } else {
                        is_default =
                            sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM registries WHERE is_default=1)")
                                .fetch_one(&mut *conn)
                                .await?;
                    }
                }
                let row = db::registries::Registry {
                    id: id.clone(),
                    name: name.into(),
                    server_address: display,
                    username: username.into(),
                    password_enc: encrypt_string(&ctx.secrets.master_key()?, &entry.password)?,
                    is_default,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                };
                if existing {
                    db::registries::update(&mut *conn, &row).await?;
                } else {
                    db::registries::insert(&mut *conn, &row).await?;
                }
            }
        }
        if selected(Category::GitRepositories) {
            for repo in data.git_repositories.unwrap_or_default() {
                let (name, url, username) = super::gitops::validate_backup_repository(
                    &repo.name,
                    &repo.url,
                    &repo.default_branch,
                    &repo.auth_type,
                    repo.username.as_deref(),
                    repo.secret.as_deref(),
                )
                .map_err(|_| invalid())?;
                let exists = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM git_repositories WHERE name=?)")
                    .bind(&name)
                    .fetch_one(&mut *conn)
                    .await?;
                if !self.accepts(Category::GitRepositories, exists) {
                    continue;
                }
                let secret = repo
                    .secret
                    .map(|s| encrypt_string(&ctx.secrets.master_key()?, &s))
                    .transpose()?;
                sqlx::query(
                    "INSERT INTO git_repositories(id,name,url,default_branch,auth_type,username,secret_enc,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?8)
                    ON CONFLICT(name) DO UPDATE SET url=excluded.url,default_branch=excluded.default_branch,auth_type=excluded.auth_type,
                    username=excluded.username,secret_enc=excluded.secret_enc,updated_at=excluded.updated_at",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(name)
                .bind(url)
                .bind(repo.default_branch)
                .bind(repo.auth_type)
                .bind(username)
                .bind(secret)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            }
        }
        if selected(Category::NotificationChannels) {
            for channel in data.notification_channels.unwrap_or_default() {
                let name = channel.name.trim();
                let endpoint = channel.endpoint.trim();
                notifications::validate_channel(name, &channel.provider, &channel.events, Some(endpoint))
                    .map_err(|_| invalid())?;
                let exists = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM notification_channels WHERE name=?)")
                    .bind(name)
                    .fetch_one(&mut *conn)
                    .await?;
                if !self.accepts(Category::NotificationChannels, exists) {
                    continue;
                }
                sqlx::query(
                    "INSERT INTO notification_channels(id,name,provider,endpoint_enc,events_json,enabled,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?7)
                    ON CONFLICT(name) DO UPDATE SET provider=excluded.provider, endpoint_enc=excluded.endpoint_enc,events_json=excluded.events_json,enabled=excluded.enabled,updated_at=excluded.updated_at",
                )
                .bind(Uuid::new_v4().to_string())
                .bind(name)
                .bind(channel.provider)
                .bind(encrypt_string(&ctx.secrets.master_key()?,endpoint)?)
                .bind(serde_json::to_string(&channel.events)?)
                .bind(channel.enabled)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            }
        }
        let mut reconnect = false;
        if selected(Category::NetworkSettings)
            && let Some(mut network) = data.network_settings
        {
            let (settings, passwords) = network_parts(&network);
            network_settings::validate_backup_settings(&settings, &passwords).map_err(|_| invalid())?;
            let previous = db::kv::get(&mut *conn, NETWORK).await?;
            if self.accepts(Category::NetworkSettings, previous.is_some()) {
                network.convert(&ctx.secrets.master_key()?, false)?;
                let previous = previous
                    .and_then(|value| serde_json::from_value(value).ok())
                    .unwrap_or_default();
                let next = serde_json::from_value(serde_json::to_value(network)?)?;
                self.affected_envs
                    .extend(network_settings::write_settings(ctx, conn, &previous, &next).await?);
                self.network_saved = true;
            }
        }
        if selected(Category::KnownHosts) {
            for host in data.known_hosts.unwrap_or_default() {
                let exists = db::known_hosts::get(&mut *conn, &host.host, host.port).await?.is_some();
                if self.accepts(Category::KnownHosts, exists) {
                    db::known_hosts::trust(&mut *conn, &host.host, host.port, &host.fingerprint).await?;
                    reconnect = true;
                }
            }
        }
        if reconnect {
            self.affected_envs = sqlx::query_scalar("SELECT id FROM environments")
                .fetch_all(&mut *conn)
                .await?;
        }
        if selected(Category::AppstoreSources)
            && let Some(sources) = data.appstore_sources
        {
            let mut settings = store_settings(conn).await?;
            let mut changed = false;
            for source in sources {
                let pos = settings.sources.iter().position(|s| s.id == source.id);
                if self.accepts(Category::AppstoreSources, pos.is_some()) {
                    if let Some(i) = pos {
                        settings.sources[i] = source;
                    } else {
                        settings.sources.push(source);
                    }
                    changed = true;
                }
            }
            if changed {
                appstore::validate_sources(&settings)?;
                db::kv::set(&mut *conn, STORE, &serde_json::to_value(settings)?).await?;
            }
        }
        if selected(Category::Preferences)
            && let Some(prefs) = data.preferences
            && self.accepts(
                Category::Preferences,
                ctx.data_dir.join("app-settings.json").try_exists()?,
            )
        {
            self.restore_desktop = Some(prefs.desktop_settings);
            self.result.frontend_preferences = Some(prefs.frontend_preferences);
        }
        Ok(())
    }

    async fn jobs(
        &mut self,
        conn: &mut SqliteConnection,
        jobs: Vec<SavedJob>,
        remapped: HashMap<String, String>,
    ) -> AppResult<()> {
        let mut existing: Vec<(String, String, Option<String>)> =
            sqlx::query_as("SELECT id,name,environment_id FROM scheduled_jobs ORDER BY id")
                .fetch_all(&mut *conn)
                .await?;
        for job in jobs {
            let name = job.name.trim();
            scheduler::validate_job(
                name,
                job.interval_secs,
                &job.job_type,
                job.environment_id.is_some(),
                &job.config_json,
            )
            .map_err(|_| invalid())?;
            let env = match job.environment_id {
                None => None,
                Some(source) => {
                    let id =
                        match remapped.get(&source) {
                            Some(id) => Some(id.clone()),
                            None => sqlx::query_scalar(
                                "SELECT id FROM environments WHERE id=?1 OR name=?2 ORDER BY (id=?1) DESC,id LIMIT 1",
                            )
                            .bind(source)
                            .bind(job.environment_name)
                            .fetch_optional(&mut *conn)
                            .await?,
                        };
                    if id.is_none() {
                        self.preview
                            .categories
                            .iter_mut()
                            .find(|c| c.category == Category::ScheduledJobs)
                            .unwrap()
                            .unavailable += 1;
                        self.result.skipped += 1;
                        continue;
                    }
                    id
                }
            };
            let pos = existing
                .iter()
                .position(|(_, existing_name, id)| existing_name == name && *id == env);
            let id = pos
                .map(|i| existing.remove(i).0)
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            if !self.accepts(Category::ScheduledJobs, pos.is_some()) {
                continue;
            }
            let next = job.enabled.then(|| {
                (chrono::Utc::now() + chrono::Duration::seconds(job.interval_secs.into()))
                    .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
            });
            sqlx::query(
                    "INSERT INTO scheduled_jobs(id,name,environment_id,job_type,interval_secs,config_json,enabled,next_run_at,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?9)
                ON CONFLICT(id) DO UPDATE SET job_type=excluded.job_type,interval_secs=excluded.interval_secs,config_json=excluded.config_json,enabled=excluded.enabled,
                next_run_at=excluded.next_run_at,updated_at=excluded.updated_at",
                )
                .bind(id)
                .bind(name)
                .bind(env)
                .bind(job.job_type)
                .bind(job.interval_secs)
                .bind(job.config_json)
                .bind(job.enabled)
                .bind(next)
                .bind(db::now())
                .execute(&mut *conn)
                .await?;
        }
        Ok(())
    }
}

async fn preview_config_backup(ctx: &AppState, file_path: String, passphrase: String) -> AppResult<BackupPreview> {
    let data = read_backup(file_path, passphrase).await?;
    Ok(Restore::apply(ctx, data, &Category::all(), None).await?.preview)
}

async fn import_config_backup(ctx: &AppState, input: ImportBackupInput) -> AppResult<BackupImportResult> {
    activity::audited(ctx, None, "backup", None, "import", async {
        let data = read_backup(input.file_path, input.passphrase).await?;
        Ok(Restore::apply(ctx, data, &input.categories, Some(input.strategy))
            .await?
            .result)
    })
    .await
}

#[cfg(test)]
mod tests;
