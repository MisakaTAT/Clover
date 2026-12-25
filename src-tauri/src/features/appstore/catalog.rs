use crate::{AppState, db::kv};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use log::debug;
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use tokio::fs;
use tokio::io::AsyncReadExt;

use crate::error::{AppError, AppResult};
use crate::features::appstore::types::{
    AppDetail, AppListItem, AppManifest, AppVersionInfo, AppstoreCacheInfo, AppstoreSettings, AppstoreSource,
    VersionManifest,
};
use crate::utils::formatting::format_bytes_u64;

const APPSTORE_SETTINGS: &str = "appstore_settings";
const DEFAULT_APPSTORE_1PANEL_REPO_URL: &str = "https://github.com/1Panel-dev/appstore.git";
const DEFAULT_APPSTORE_OKXLIN_REPO_URL: &str = "https://github.com/okxlin/appstore.git";

pub(crate) struct AppstoreRepo {
    db: sqlx::SqlitePool,
    cache_root_dir: PathBuf,
}

impl AppstoreRepo {
    pub(crate) fn new(ctx: &AppState) -> Self {
        Self {
            db: ctx.db.clone(),
            cache_root_dir: ctx.data_dir.join("appstore_cache"),
        }
    }
    fn apps_dir(&self, cache_dir: &Path) -> PathBuf {
        cache_dir.join("apps")
    }

    /// `code` 直接决定文案，避免把「应用标识」这类中文名词当参数传进来
    pub(crate) fn ensure_safe_component(code: &'static str, value: &str) -> AppResult<()> {
        if is_safe_path_component(value) {
            return Ok(());
        }
        Err(AppError::validation(code).param("value", value))
    }

    fn app_dir(&self, cache_dir: &Path, app_key: &str) -> PathBuf {
        self.apps_dir(cache_dir).join(app_key)
    }

    pub(super) fn cache_dir_for_source(&self, source: &AppstoreSource) -> PathBuf {
        // Editing a source keeps its ID. Never expose a previous repository under the new URL.
        let digest = Sha256::digest(source.repo_url.trim().as_bytes());
        let suffix = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest);
        self.cache_root_dir.join(format!("{}-{suffix}", source.id))
    }

    pub(super) async fn source(&self, id: &str) -> AppResult<AppstoreSource> {
        self.load_settings()
            .await?
            .sources
            .into_iter()
            .find(|source| source.id == id)
            .ok_or_else(|| AppError::not_found("appstore.source_not_found").param("source_id", id))
    }

    pub(crate) async fn resolve_version_dir(
        &self,
        source_id: &str,
        app_key: &str,
        version: &str,
    ) -> AppResult<(String, PathBuf)> {
        let source = self.source(source_id).await?;
        let path = self.version_dir(&source, app_key, version).await?;
        Ok((source.id, path))
    }

    pub(super) async fn version_dir(
        &self,
        source: &AppstoreSource,
        app_key: &str,
        version: &str,
    ) -> AppResult<PathBuf> {
        Self::ensure_safe_component("appstore.app_key_invalid", app_key)?;
        if !is_version_name(version) {
            return Err(AppError::validation("appstore.version_invalid").param("value", version));
        }
        let cache = self.cache_dir_for_source(source);
        let app = self.app_dir(&cache, app_key);
        let path = app.join(version);
        if is_directory(&cache).await?
            && is_directory(&self.apps_dir(&cache)).await?
            && is_directory(&app).await?
            && is_directory(&path).await?
        {
            return Ok(path);
        }
        Err(AppError::not_found("appstore.version_not_found")
            .param("app", app_key)
            .param("version", version))
    }

    pub(crate) async fn load_settings(&self) -> AppResult<AppstoreSettings> {
        let Some(value) = kv::get(&self.db, APPSTORE_SETTINGS).await? else {
            return Ok(default_appstore_settings());
        };
        let settings = serde_json::from_value(value)
            .map_err(|e| AppError::internal("appstore.settings_parse_failed").with_source(e))?;
        validate_sources(&settings)?;
        Ok(settings)
    }

    pub(crate) async fn save_settings(&self, mut settings: AppstoreSettings) -> AppResult<AppstoreSettings> {
        validate_sources(&settings)?;
        for source in &mut settings.sources {
            source.name = source.name.trim().to_owned();
            if source.name.is_empty() {
                source.name = "appstore.unnamed_source".into();
            }
            source.repo_url = source.repo_url.trim().to_owned();
        }
        kv::set(&self.db, APPSTORE_SETTINGS, &serde_json::to_value(&settings)?).await?;
        Ok(settings)
    }

    pub(crate) async fn get_cache_info(&self) -> AppResult<AppstoreCacheInfo> {
        let cache_dir = &self.cache_root_dir;
        let exists = is_directory(cache_dir).await?;
        let size_bytes = if exists {
            super::measure_dir_size(cache_dir).await?
        } else {
            0
        };
        Ok(AppstoreCacheInfo {
            cache_dir: cache_dir.display().to_string(),
            exists,
            size: format_bytes_u64(size_bytes),
        })
    }

    pub(crate) async fn clear_cache(&self) -> AppResult<()> {
        match fs::remove_dir_all(&self.cache_root_dir).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(error) => Err(AppError::internal("appstore.cache_clear_failed").with_source(error)),
        }
    }

    pub(crate) async fn list_apps(&self, source_id: Option<&str>) -> AppResult<Vec<AppListItem>> {
        let mut items = Vec::new();
        if let Some(id) = source_id {
            return self.list_source(&self.source(id).await?).await;
        }
        for source in self.load_settings().await?.sources.into_iter().filter(|s| s.enabled) {
            items.extend(self.list_source(&source).await?);
        }
        Ok(items)
    }

    async fn list_source(&self, source: &AppstoreSource) -> AppResult<Vec<AppListItem>> {
        let cache_dir = self.cache_dir_for_source(source);
        let apps_dir = self.apps_dir(&cache_dir);
        debug!(target: "clover_lib::features::appstore_repo", "listing appstore apps; apps_dir={}", apps_dir.display());
        if !is_directory(&apps_dir).await? {
            return Ok(vec![]);
        }

        let mut items = Vec::new();
        let mut entries = fs::read_dir(&apps_dir)
            .await
            .map_err(|e| AppError::internal("appstore.apps_dir_read_failed").with_source(e))?;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|e| AppError::internal("appstore.apps_dir_entry_failed").with_source(e))?
        {
            if !entry
                .file_type()
                .await
                .map_err(|e| AppError::internal("appstore.apps_dir_entry_type_failed").with_source(e))?
                .is_dir()
            {
                continue;
            }

            let app_dir = entry.path();
            let key = entry.file_name().to_string_lossy().into_owned();
            let manifest = match self.read_manifest(&app_dir).await {
                Ok(Some(manifest)) => manifest,
                Ok(None) => continue,
                Err(error) => {
                    log::warn!("cannot load manifest in {}: {error}", app_dir.display());
                    continue;
                }
            };

            items.push(AppListItem {
                source_id: source.id.clone(),
                key,
                name: manifest.additional.name,
                app_type: manifest.additional.app_type,
                tags: manifest.tags,
                tags_en: manifest.additional.tags,
                description: manifest.additional.description,
                short_desc_zh: manifest.additional.short_desc_zh,
                short_desc_en: manifest.additional.short_desc_en,
                website: manifest.additional.website.unwrap_or_default(),
            });
        }

        items.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(items)
    }

    pub(crate) async fn get_app_icon(&self, source_id: &str, app_key: &str) -> AppResult<String> {
        Self::ensure_safe_component("appstore.app_key_invalid", app_key)?;
        let source = self.source(source_id).await?;
        let app_dir = self.app_dir(&self.cache_dir_for_source(&source), app_key);
        if !is_directory(&app_dir).await? {
            return Err(AppError::not_found("appstore.app_not_found").param("app", app_key));
        }
        Ok(self.read_icon_base64(&app_dir).await)
    }

    pub(crate) async fn get_app_detail(&self, source_id: &str, app_key: &str) -> AppResult<AppDetail> {
        Self::ensure_safe_component("appstore.app_key_invalid", app_key)?;
        let source = self.source(source_id).await?;
        let app_dir = self.app_dir(&self.cache_dir_for_source(&source), app_key);
        if is_directory(&app_dir).await? {
            return self.read_detail(source.id, app_key, app_dir).await;
        }
        Err(AppError::not_found("appstore.app_not_found").param("app", app_key))
    }

    async fn read_detail(&self, source_id: String, app_key: &str, app_dir: PathBuf) -> AppResult<AppDetail> {
        let manifest = self
            .read_manifest(&app_dir)
            .await?
            .ok_or_else(|| AppError::not_found("appstore.manifest_not_found").param("app", app_key))?;

        let readme_zh = read_optional(&app_dir.join("README.md")).await.unwrap_or_default();
        let readme_en = read_optional(&app_dir.join("README_en.md")).await.unwrap_or_default();

        Ok(AppDetail {
            source_id,
            key: app_key.to_string(),
            name: manifest.additional.name,
            tags: manifest.tags,
            tags_en: manifest.additional.tags,
            description: manifest.additional.description,
            short_desc_zh: manifest.additional.short_desc_zh,
            short_desc_en: manifest.additional.short_desc_en,
            website: manifest.additional.website.unwrap_or_default(),
            github: manifest.additional.github.unwrap_or_default(),
            document: manifest.additional.document.unwrap_or_default(),
            icon: self.read_icon_base64(&app_dir).await,
            versions: self.read_version_infos(&app_dir).await?,
            readme_zh,
            readme_en,
        })
    }

    async fn read_manifest(&self, app_dir: &Path) -> AppResult<Option<AppManifest>> {
        let data_yml = app_dir.join("data.yml");
        let yaml_str = match fs::read_to_string(data_yml).await {
            Ok(text) => text,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(AppError::internal("appstore.manifest_read_failed").with_source(error)),
        };
        let manifest = serde_yaml::from_str(&yaml_str)
            .map_err(|e| AppError::internal("appstore.manifest_parse_failed").with_source(e))?;
        Ok(Some(manifest))
    }

    async fn read_icon_base64(&self, app_dir: &Path) -> String {
        const MAX_ICON_BYTES: u64 = 256 * 1024;
        let logo_path = app_dir.join("logo.png");
        let read = async {
            let mut bytes = Vec::new();
            fs::File::open(&logo_path)
                .await?
                .take(MAX_ICON_BYTES + 1)
                .read_to_end(&mut bytes)
                .await?;
            std::io::Result::Ok(bytes)
        };
        match read.await {
            Ok(bytes) if bytes.len() as u64 <= MAX_ICON_BYTES => STANDARD.encode(bytes),
            Ok(_) => String::new(),
            Err(error) if error.kind() == ErrorKind::NotFound => String::new(),
            Err(error) => {
                log::warn!("cannot load icon {}: {error}", logo_path.display());
                String::new()
            }
        }
    }

    // Only inspect filenames for update checks. Loading every preview, icon and README
    // would make the cost depend on the size of all installed templates.
    pub(super) async fn versions(
        &self,
        source: &AppstoreSource,
        app_key: &str,
    ) -> AppResult<Option<(String, Vec<String>)>> {
        let cache = self.cache_dir_for_source(source);
        let app = self.app_dir(&cache, app_key);
        if !is_safe_path_component(app_key)
            || !is_directory(&cache).await?
            || !is_directory(&self.apps_dir(&cache)).await?
            || !is_directory(&app).await?
        {
            return Ok(None);
        }
        let Some(manifest) = self.read_manifest(&app).await? else {
            return Ok(None);
        };
        Ok(Some((manifest.additional.name, Self::version_names(&app).await?)))
    }

    async fn version_names(app_dir: &Path) -> AppResult<Vec<String>> {
        let mut names = Vec::new();
        let mut entries = fs::read_dir(app_dir).await?;
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().into_owned();
            if is_version_name(&name)
                && entry.file_type().await?.is_dir()
                && fs::symlink_metadata(entry.path().join("docker-compose.yml"))
                    .await
                    .is_ok_and(|m| m.is_file())
            {
                names.push(name);
            }
        }
        names.sort_by(|a, b| compare_versions(b, a).then_with(|| b.cmp(a)));
        Ok(names)
    }

    async fn read_version_infos(&self, app_dir: &Path) -> AppResult<Vec<AppVersionInfo>> {
        let mut version_infos = Vec::new();
        for ver_name in Self::version_names(app_dir).await? {
            let ver_dir = app_dir.join(&ver_name);
            let Some(compose_preview) = read_optional(&ver_dir.join("docker-compose.yml")).await else {
                continue;
            };
            let ver_data = ver_dir.join("data.yml");
            let mut form_fields = match read_optional(&ver_data).await {
                Some(yaml) => match serde_yaml::from_str::<VersionManifest>(&yaml) {
                    Ok(vm) => vm.additional.form_fields,
                    Err(error) => {
                        log::warn!("invalid version manifest {}: {error}", ver_data.display());
                        Vec::new()
                    }
                },
                None => Vec::new(),
            };
            if let Some(runtime) = super::runtime::detect(&compose_preview) {
                runtime.extend_form(&mut form_fields, &ver_name);
            }
            version_infos.push(AppVersionInfo {
                version: ver_name,
                form_fields,
                compose_preview,
            });
        }
        Ok(version_infos)
    }
}

// Compare digit runs by magnitude without overflowing on timestamps or build IDs.
fn number_cmp(a: &str, b: &str) -> Ordering {
    let a = a.trim_start_matches('0');
    let b = b.trim_start_matches('0');
    a.len().cmp(&b.len()).then_with(|| a.cmp(b))
}

fn natural_cmp(mut a: &str, mut b: &str) -> Ordering {
    while !a.is_empty() && !b.is_empty() {
        let digits = |s: &str| s.bytes().take_while(u8::is_ascii_digit).count();
        let (n, m) = (digits(a), digits(b));
        let order = if n > 0 && m > 0 {
            let order = number_cmp(&a[..n], &b[..m]);
            a = &a[n..];
            b = &b[m..];
            order
        } else {
            let mut left = a.chars();
            let mut right = b.chars();
            let order = left.next().cmp(&right.next());
            a = left.as_str();
            b = right.as_str();
            order
        };
        if !order.is_eq() {
            return order;
        }
    }
    a.len().cmp(&b.len())
}

fn version_parts(version: &str) -> (&str, Option<&str>) {
    let version = version
        .strip_prefix(['v', 'V'])
        .filter(|s| s.starts_with(|c: char| c.is_ascii_digit()))
        .unwrap_or(version);
    let base = version.split_once('+').map_or(version, |(base, _)| base);
    let (core, pre) = base.split_once('-').unwrap_or((base, ""));
    if core.split('.').all(is_numeric) {
        (core, (!pre.is_empty()).then_some(pre))
    } else {
        (base, None)
    }
}

fn is_numeric(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn prerelease_cmp(a: &str, b: &str) -> Ordering {
    let mut left = a.split('.');
    let mut right = b.split('.');
    loop {
        let (x, y) = match (left.next(), right.next()) {
            (Some(x), Some(y)) => (x, y),
            (x, y) => return x.cmp(&y),
        };
        let order = match (is_numeric(x), is_numeric(y)) {
            (true, true) => number_cmp(x, y),
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            (false, false) => x.cmp(y),
        };
        if !order.is_eq() {
            return order;
        }
    }
}

fn compare_versions(a: &str, b: &str) -> Ordering {
    let (a, pre_a) = version_parts(a);
    let (b, pre_b) = version_parts(b);
    natural_cmp(a, b).then_with(|| match (pre_a, pre_b) {
        // SemVer releases outrank prereleases. Numeric identifiers sort below text.
        (Some(left), Some(right)) if a.split('.').count() != 3 => natural_cmp(left, right),
        (Some(a), Some(b)) => prerelease_cmp(a, b),
        _ => pre_a.is_none().cmp(&pre_b.is_none()),
    })
}

pub(super) fn is_upgrade(installed: &str, candidate: &str) -> bool {
    // Moving aliases like "latest" and unrelated tag families have no version ordering.
    fn prefix(tag: &str) -> Option<&str> {
        let (core, _) = version_parts(tag);
        core.find(|c: char| c.is_ascii_digit()).map(|index| &core[..index])
    }
    prefix(installed).is_some_and(|p| Some(p) == prefix(candidate)) && compare_versions(candidate, installed).is_gt()
}

async fn read_optional(path: &Path) -> Option<String> {
    match fs::read_to_string(path).await {
        Ok(text) => Some(text),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        Err(error) => {
            log::warn!("cannot read {}: {error}", path.display());
            None
        }
    }
}

pub(crate) fn default_appstore_settings() -> AppstoreSettings {
    AppstoreSettings {
        sources: default_appstore_sources(),
    }
}

pub(crate) fn validate_sources(settings: &AppstoreSettings) -> AppResult<()> {
    let mut ids = std::collections::HashSet::new();
    for source in &settings.sources {
        if !is_safe_path_component(&source.id) || !ids.insert(&source.id) {
            return Err(AppError::validation("appstore.source_id_invalid"));
        }
        if source.repo_url.trim().is_empty() {
            return Err(AppError::validation("appstore.repo_url_required"));
        }
    }
    Ok(())
}

fn default_appstore_sources() -> Vec<AppstoreSource> {
    vec![
        AppstoreSource {
            id: "1panel".to_string(),
            name: "1Panel".to_string(),
            repo_url: DEFAULT_APPSTORE_1PANEL_REPO_URL.to_string(),
            enabled: true,
        },
        AppstoreSource {
            id: "okxlin".to_string(),
            name: "Okxlin".to_string(),
            repo_url: DEFAULT_APPSTORE_OKXLIN_REPO_URL.to_string(),
            enabled: true,
        },
    ]
}

/// 这些值会被拼进缓存目录路径，必须挡住 `..` 和分隔符，否则能读写缓存目录之外的地方。
fn is_safe_path_component(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn is_version_name(version: &str) -> bool {
    // SemVer build metadata is allowed in a version directory but not in an app or source ID.
    match version.split_once('+') {
        Some((base, build)) => is_safe_path_component(base) && is_safe_path_component(build),
        None => is_safe_path_component(version),
    }
}

pub(super) async fn is_directory(path: &Path) -> AppResult<bool> {
    match fs::symlink_metadata(path).await {
        Ok(meta) => Ok(meta.is_dir()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_compare_release_prerelease_and_natural_versions() {
        for (new, old) in [
            ("1.10.0", "1.2.0"),
            ("v2.0.0", "v2.0.0-rc.1"),
            ("v2.0.0-rc.10", "2.0.0-rc.2"),
            ("2.0.0-beta", "2.0.0-10"),
            ("release-2026.10", "release-2026.9"),
            ("build12a", "build9a"),
            ("2026.12-build10", "2026.12-build9"),
        ] {
            assert!(is_upgrade(old, new), "{new} > {old}");
            assert!(!is_upgrade(new, old));
            assert!(!is_upgrade(new, new));
        }
        assert!(!is_upgrade("2.0.0+build2", "v2.0.0+build1"));
        assert_eq!(compare_versions("1.0.0-01", "1.0.0-2"), Ordering::Less);
        assert!(!is_upgrade("1.0.0-2", "1.0.0-01"));
        assert!(is_upgrade("1.0.0-01", "1.0.0-2"));
        assert_eq!(compare_versions("1.0.0-rc.00", "1.0.0-rc.0"), Ordering::Equal);
        assert!(is_upgrade("1.0.0-rc", "1.0.0-rc.0"));
        assert_eq!(compare_versions("1.0.0-rc.", "1.0.0-rc.0"), Ordering::Greater);
        assert!(!is_upgrade("release-2+build1", "release-2+build2"));
        assert!(is_version_name("1.0.0+build.123"));
        assert!(!is_version_name("1.0.0+../outside"));
        assert!(!is_upgrade("latest", "v2.0.0"));
        assert!(!is_upgrade("release-2", "10.0.0"));
    }

    #[tokio::test]
    async fn updates_only_include_newer_versions_from_the_installed_source() -> AppResult<()> {
        use crate::db;
        use crate::features::{
            appstore::{list_appstore_updates, template_cache, types::UpgradeApp, upgrade_locked},
            environments::{
                create_environment,
                types::{EnvironmentConnection, EnvironmentInput},
            },
        };
        let root = tempfile::tempdir()?;
        let ctx = AppState::for_test(root.path(), [7; 32]).await?;
        let env = create_environment(
            &ctx,
            EnvironmentInput {
                name: "dev".into(),
                group_name: None,
                tags: vec![],
                connection: EnvironmentConnection::Local {
                    socket_path: Some(root.path().join("offline.sock").display().to_string()),
                },
            },
        )
        .await?;
        let app = template_cache(&ctx, "1panel").await?.join("demo");
        for version in ["1.0.0", "1.2.0", "1.10.0", "latest"] {
            fs::create_dir_all(app.join(version)).await?;
            fs::write(
                app.join(version).join("docker-compose.yml"),
                "services: {web: {image: demo}}",
            )
            .await?;
        }
        fs::create_dir_all(app.join("9.9.9")).await?;
        fs::write(app.join("data.yml"), "tags: []\nadditionalProperties: {name: Demo, tags: [], shortDescZh: demo, shortDescEn: demo, type: tool, description: {}}\n").await?;
        for (name, source_type, source_id, version) in [
            ("first", "appstore", "1panel", "1.0.0"),
            ("second", "appstore", "1panel", "1.2.0"),
            ("absent", "appstore", "removed", "1.0.0"),
            ("different", "appstore", "okxlin", "1.0.0"),
            ("manual", "manual", "1panel", "1.0.0"),
            ("newer", "appstore", "1panel", "2.0.0"),
            ("current", "appstore", "1panel", "1.10.0"),
        ] {
            let meta = serde_json::json!({"source_id": source_id, "app_key":"demo", "version":version});
            db::stacks::insert(
                &ctx.db,
                &db::stacks::Stack {
                    id: name.into(),
                    environment_id: env.id.clone(),
                    name: name.into(),
                    source_type: source_type.into(),
                    working_dir: root.path().join(name).display().to_string(),
                    compose_file: "docker-compose.yml".into(),
                    compose_yaml: String::new(),
                    env_enc: None,
                    source_meta_json: Some(meta.to_string()),
                    status: "unknown".into(),
                    created_at: db::now(),
                    updated_at: db::now(),
                },
            )
            .await?;
        }
        let updates = list_appstore_updates(&ctx, &env.id).await?;
        assert_eq!(updates.len(), 2);
        assert_eq!(updates[0].stack_name, "first");
        assert_eq!(updates[0].app_name, "Demo");
        assert_eq!(updates[0].latest_version, "1.10.0");
        assert_eq!(updates[0].available_versions, ["1.10.0", "1.2.0"]);
        assert_eq!(updates[1].available_versions, ["1.10.0"]);
        assert!(list_appstore_updates(&ctx, "other").await?.is_empty());
        let repo = AppstoreRepo::new(&ctx);
        let mut settings = repo.load_settings().await?;
        settings.sources.iter_mut().find(|s| s.id == "1panel").unwrap().enabled = false;
        repo.save_settings(settings).await?;
        assert!(list_appstore_updates(&ctx, &env.id).await?.is_empty());
        let request = UpgradeApp {
            stack_id: updates[0].stack_id.clone(),
            version: updates[0].latest_version.clone(),
            env_values: Default::default(),
        };
        assert_eq!(
            upgrade_locked(&ctx, &env.id, &request).await.unwrap_err().code,
            "appstore.source_disabled"
        );
        Ok(())
    }

    #[test]
    fn rejects_path_traversal_components() {
        assert!(!is_safe_path_component(".."));
        assert!(!is_safe_path_component("."));
        assert!(!is_safe_path_component(""));
        assert!(!is_safe_path_component("../etc"));
        assert!(!is_safe_path_component("a/b"));
        assert!(!is_safe_path_component("a\\b"));
    }

    #[test]
    fn accepts_normal_app_and_version_names() {
        assert!(is_safe_path_component("nginx"));
        assert!(is_safe_path_component("1.25.3"));
        assert!(is_safe_path_component("my_app-2"));
    }

    #[test]
    fn rejects_invalid_settings_without_replacing_ids() {
        for id in ["", "../../escape", "okxlin"] {
            let mut settings = default_appstore_settings();
            settings.sources[0].id = id.into();
            assert_eq!(
                validate_sources(&settings).unwrap_err().code,
                "appstore.source_id_invalid"
            );
        }
        let mut settings = default_appstore_settings();
        settings.sources[0].repo_url = "  ".into();
        assert_eq!(
            validate_sources(&settings).unwrap_err().code,
            "appstore.repo_url_required"
        );
    }

    #[tokio::test]
    async fn details_and_installs_use_the_selected_source() -> AppResult<()> {
        let root = tempfile::tempdir()?;
        let repo = AppstoreRepo {
            db: crate::db::init_pool(root.path()).await?,
            cache_root_dir: root.path().join("cache"),
        };
        let mut settings = default_appstore_settings();
        settings.sources.push(AppstoreSource {
            id: "custom".into(),
            name: "Private".into(),
            repo_url: "https://example.com/apps.git".into(),
            enabled: true,
        });
        repo.save_settings(settings.clone()).await?;
        for id in ["1panel", "okxlin", "custom"] {
            let app = repo.cache_dir_for_source(&repo.source(id).await?).join("apps/demo");
            fs::create_dir_all(app.join("shared")).await?;
            fs::create_dir_all(app.join(id)).await?;
            fs::write(
                app.join("data.yml"),
                format!(
                    "name: demo
title: demo
tags: []
additionalProperties:
  key: demo
  name: {id}
  tags: []
  shortDescZh: demo
  shortDescEn: demo
  type: tool
  crossVersionUpdate: false
  limit: 1
  description: {{}}
"
                ),
            )
            .await?;
            assert_eq!(
                repo.resolve_version_dir(id, "demo", "shared").await?,
                (id.to_owned(), app.join("shared"))
            );
            assert_eq!(repo.get_app_detail(id, "demo").await?.name, id);
            assert_eq!(repo.list_apps(Some(id)).await?[0].source_id, id);
        }
        assert_eq!(repo.list_apps(None).await?.len(), 3);
        for id in ["okxlin", "custom"] {
            assert_eq!(
                repo.resolve_version_dir(id, "demo", "1panel").await.unwrap_err().code,
                "appstore.version_not_found"
            );
        }
        assert_eq!(
            repo.resolve_version_dir("missing", "demo", "shared")
                .await
                .unwrap_err()
                .code,
            "appstore.source_not_found"
        );
        assert!(repo.resolve_version_dir("1panel", "demo", "../shared").await.is_err());
        settings.sources[0].enabled = false;
        settings.sources.swap(1, 2);
        repo.save_settings(settings).await?;
        assert_eq!(repo.list_apps(None).await?.len(), 2);
        let mut disabled = repo.load_settings().await?;
        for source in &mut disabled.sources {
            source.enabled = false;
        }
        repo.save_settings(disabled).await?;
        assert!(repo.list_apps(None).await?.is_empty());
        Ok(())
    }
}
