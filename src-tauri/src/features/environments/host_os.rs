use super::types::HostOsInfo;
use crate::{
    AppState,
    db::environments,
    runtime::HostOsCache,
    transport::{HostExecutor, executor::HostKind},
};
use std::{sync::Arc, time::Duration};

const PROBE_SCRIPT: &str = r#"export LC_ALL=C
[ -r /etc/os-release ] && { printf '__OS_RELEASE__\n'; cat /etc/os-release; printf '\n'; }
[ -r /etc.defaults/VERSION ] && { printf '__SYNOLOGY__\n'; cat /etc.defaults/VERSION; printf '\n'; }
[ -r /etc/VERSION ] && [ ! -r /etc.defaults/VERSION ] && { printf '__SYNOLOGY__\n'; cat /etc/VERSION; printf '\n'; }
[ -r /etc/config/uLinux.conf ] && printf '__QNAP__\n'
[ -r /etc/unraid-version ] && { printf '__UNRAID__\n'; cat /etc/unraid-version; printf '\n'; }
exit 0"#;

pub(crate) async fn resolve_and_cache(
    ctx: &AppState,
    env_id: &str,
    slot: Arc<tokio::sync::Mutex<HostOsCache>>,
    executor: &dyn HostExecutor,
    docker_os: &str,
    docker_os_type: &str,
    kernel_version: &str,
) -> Option<HostOsInfo> {
    let mut signals = HostOsSignals {
        docker_os,
        docker_os_type,
        kernel_version,
        is_local: matches!(executor.kind(), HostKind::Local),
        local_target_os: std::env::consts::OS,
        ..Default::default()
    };
    let mut detected = detect_host_os(&signals);
    let mut cache = slot.lock().await;
    if matches!(executor.kind(), HostKind::Remote) && detected.as_ref().is_none_or(|os| os.id == "linux") {
        if cache.probed {
            if let Some(previous) = &cache.detected
                && previous.id != "linux"
            {
                detected = Some(previous.clone());
            }
        } else {
            match tokio::time::timeout(Duration::from_secs(3), executor.exec(PROBE_SCRIPT)).await {
                Ok(Ok(output)) if output.exit_code == 0 => {
                    parse_probe(&output.stdout, &mut signals);
                    detected = detect_host_os(&signals);
                }
                Ok(Ok(output)) => {
                    log::debug!(
                        "remote host OS probe exited unsuccessfully; env_id={env_id} exit_code={}",
                        output.exit_code
                    )
                }
                Ok(Err(error)) => {
                    log::debug!("remote host OS probe failed; env_id={env_id} code={}", error.code)
                }
                Err(_) => {
                    log::debug!("remote host OS probe timed out; env_id={env_id}")
                }
            }
            cache.probed = true;
        }
    }
    cache.detected.clone_from(&detected);
    if detected.is_some() && cache.persisted != detected {
        // Serialize only the write with target edits. A late probe belongs to the old slot.
        let _session = ctx.runtime.sessions.acquire(env_id).await;
        if ctx.runtime.owns_host_os_cache(env_id, &slot) {
            match environments::set_host_os(&ctx.db, env_id, detected.as_ref()).await {
                Ok(()) => cache.persisted.clone_from(&detected),
                Err(error) => {
                    log::warn!(
                        "failed to persist detected host OS; env_id={env_id} code={}",
                        error.code
                    )
                }
            }
        }
    }
    detected
}

#[derive(Debug, Default)]
pub struct HostOsSignals<'a> {
    pub docker_os: &'a str,
    pub docker_os_type: &'a str,
    pub kernel_version: &'a str,
    pub is_local: bool,
    pub local_target_os: &'a str,
    pub os_release: Option<&'a str>,
    pub synology_version: Option<&'a str>,
    pub has_qnap_conf: bool,
    pub unraid_version: Option<&'a str>,
}

pub(super) fn parse_probe<'a>(output: &'a str, signals: &mut HostOsSignals<'a>) {
    for section in output.trim_start_matches("__").split("\n__") {
        let (marker, body) = section.split_once('\n').unwrap_or((section, ""));
        match marker.trim_end() {
            "OS_RELEASE__" => signals.os_release = Some(body.trim()),
            "SYNOLOGY__" => signals.synology_version = Some(body.trim()),
            "UNRAID__" => signals.unraid_version = Some(body.trim()),
            "QNAP__" => signals.has_qnap_conf = true,
            _ => {}
        }
    }
}

fn clean(value: &str) -> &str {
    let value = value.trim();
    let value = value
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .or_else(|| value.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')))
        .unwrap_or(value)
        .trim();
    if value.eq_ignore_ascii_case("(unknown)") || value.eq_ignore_ascii_case("N/A") {
        ""
    } else {
        value
    }
}

fn property(source: &str, key: &str) -> String {
    source
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once('=')?;
            name.trim()
                .eq_ignore_ascii_case(key)
                .then(|| clean(value).replace("\\\"", "\"").replace("\\\\", "\\"))
        })
        .unwrap_or_default()
}

fn contains_word(text: &str, word: &str) -> bool {
    text.split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|part| part == word)
}

// Derivatives precede their parent distributions when both names occur in the same field.
const LINUX_DISTROS: &[(&str, &str, &[&str])] = &[
    ("ubuntu", "Ubuntu", &["ubuntu"]),
    ("rockylinux", "Rocky Linux", &["rocky", "rockylinux"]),
    ("almalinux", "AlmaLinux", &["alma", "almalinux"]),
    ("centos", "CentOS", &["centos"]),
    ("fedora", "Fedora", &["fedora"]),
    ("kalilinux", "Kali Linux", &["kali", "kalilinux"]),
    ("linuxmint", "Linux Mint", &["linuxmint", "linux mint"]),
    ("popos", "Pop!_OS", &["pop", "popos"]),
    ("deepin", "deepin", &["deepin"]),
    ("mxlinux", "MX Linux", &["mx linux", "mxlinux"]),
    ("manjaro", "Manjaro", &["manjaro"]),
    ("endeavouros", "EndeavourOS", &["endeavouros"]),
    ("archlinux", "Arch Linux", &["arch", "archlinux"]),
    ("alpinelinux", "Alpine Linux", &["alpine", "alpinelinux"]),
    ("opensuse", "openSUSE", &["opensuse"]),
    ("suse", "SUSE", &["sles", "suse"]),
    ("redhat", "Red Hat Enterprise Linux", &["rhel", "red hat", "redhat"]),
    ("nixos", "NixOS", &["nixos"]),
    ("gentoo", "Gentoo", &["gentoo"]),
    ("voidlinux", "Void Linux", &["void", "voidlinux"]),
    ("slackware", "Slackware", &["slackware"]),
    ("debian", "Debian", &["debian"]),
];

fn distro(text: &str) -> Option<(&'static str, &'static str)> {
    if text.is_empty() {
        return None;
    }
    LINUX_DISTROS.iter().find_map(|&(id, label, aliases)| {
        aliases
            .iter()
            .any(|alias| {
                if alias.contains(' ') {
                    text.contains(alias)
                } else {
                    contains_word(text, alias)
                }
            })
            .then_some((id, label))
    })
}

fn versioned(id: &str, label: &str, source: &str, key: &str) -> HostOsInfo {
    let version = property(source, key);
    HostOsInfo {
        id: id.into(),
        name: if version.is_empty() {
            label.into()
        } else {
            format!("{label} {version}")
        },
    }
}

pub fn detect_host_os(signals: &HostOsSignals<'_>) -> Option<HostOsInfo> {
    let docker = clean(signals.docker_os);
    let os = docker.to_ascii_lowercase();
    let kernel = signals.kernel_version.to_ascii_lowercase();
    let release = signals.os_release.unwrap_or_default();
    let release_lower = release.to_ascii_lowercase();
    let pretty = property(release, "PRETTY_NAME");
    let pretty_lower = pretty.to_ascii_lowercase();
    let release_id = property(release, "ID").to_ascii_lowercase();
    let os_type = signals.docker_os_type.trim();
    let name = [pretty.as_str(), docker]
        .into_iter()
        .find(|value| !value.is_empty() && !value.eq_ignore_ascii_case("linux"));
    let info = |id: &str, label: &str| HostOsInfo {
        id: id.into(),
        name: name.unwrap_or(label).into(),
    };
    let mentions = |keyword: &str| os.contains(keyword) || release_lower.contains(keyword);

    if let Some(source) = signals.synology_version.filter(|source| !source.trim().is_empty()) {
        return Some(versioned("synology", "Synology DSM", source, "productversion"));
    }
    if os.contains("synology") || contains_word(&os, "dsm") || kernel.contains("synology") {
        return Some(info("synology", "Synology DSM"));
    }
    if signals.has_qnap_conf || ["qnap", "qts", "quts"].iter().any(|s| os.contains(s)) {
        return Some(info("qnap", "QNAP"));
    }
    if mentions("truenas") {
        return Some(info("truenas", "TrueNAS"));
    }
    if let Some(source) = signals.unraid_version.filter(|source| !source.trim().is_empty()) {
        return Some(versioned("unraid", "Unraid", source, "version"));
    }
    if os.contains("unraid") {
        return Some(info("unraid", "Unraid"));
    }
    if kernel.contains("-pve") || mentions("proxmox") {
        return Some(info("proxmox", "Proxmox VE"));
    }
    if ["openwrt", "immortalwrt", "istoreos", "lede"]
        .iter()
        .any(|s| mentions(s))
    {
        return Some(info("openwrt", "OpenWrt"));
    }
    for (id, label) in [
        ("opnsense", "OPNsense"),
        ("pfsense", "pfSense"),
        ("talos", "Talos Linux"),
    ] {
        if mentions(id) {
            return Some(info(id, label));
        }
    }
    if release_id == "raspbian"
        || [&pretty_lower, &os]
            .iter()
            .any(|s| s.contains("raspbian") || s.contains("raspberry pi"))
    {
        return Some(info("raspberrypi", "Raspberry Pi OS"));
    }

    let id = if release_id == "mx" { "mxlinux" } else { &release_id };
    if let Some((id, label)) = distro(id)
        .or_else(|| distro(&pretty_lower))
        .or_else(|| distro(&os))
        .or_else(|| distro(&property(release, "ID_LIKE").to_ascii_lowercase()))
    {
        return Some(info(id, label));
    }
    for (id, label) in [("freebsd", "FreeBSD"), ("openbsd", "OpenBSD"), ("netbsd", "NetBSD")] {
        if mentions(id) {
            return Some(info(id, label));
        }
    }
    let local_os = if signals.is_local { signals.local_target_os } else { "" };
    if ["docker desktop", "orbstack", "rancher desktop", "lima", "colima"]
        .iter()
        .any(|s| os.contains(s))
    {
        let (id, label) = match local_os {
            "macos" => ("macos", "macOS"),
            "windows" => ("windows", "Windows"),
            "linux" => ("linux", "Linux"),
            _ if os.contains("rancher") => return Some(info("rancher", "Rancher Desktop")),
            _ => return Some(info("docker", "Docker")),
        };
        return Some(HostOsInfo {
            id: id.into(),
            name: format!("{label} · {docker}"),
        });
    }
    if os_type.eq_ignore_ascii_case("windows") || os.contains("windows") {
        return Some(info("windows", "Windows"));
    }
    if os.contains("macos") || os.contains("darwin") || (local_os == "macos" && name.is_none()) {
        return Some(info("macos", "macOS"));
    }
    (os_type.eq_ignore_ascii_case("linux") || os.contains("linux")).then(|| info("linux", "Linux"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{AppResult, transport::executor::ExecOutput};
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct Remote(AtomicUsize);

    #[async_trait::async_trait]
    impl HostExecutor for Remote {
        fn kind(&self) -> HostKind {
            HostKind::Remote
        }

        async fn exec(&self, command: &str) -> AppResult<ExecOutput> {
            assert_eq!(command, PROBE_SCRIPT);
            self.0.fetch_add(1, Ordering::Relaxed);
            tokio::task::yield_now().await;
            Ok(ExecOutput {
                stdout: "__OS_RELEASE__\nID=openwrt\n".into(),
                stderr: String::new(),
                exit_code: 0,
            })
        }
    }

    #[tokio::test]
    async fn concurrent_checks_share_one_probe_and_old_results_cannot_overwrite_new_targets() -> AppResult<()> {
        use crate::features::environments::{
            create_environment, list_environments,
            types::{EnvironmentConnection, EnvironmentInput},
        };
        let dir = tempfile::tempdir()?;
        let ctx = AppState::for_test(dir.path(), [13; 32]).await?;
        let env = create_environment(
            &ctx,
            EnvironmentInput {
                name: "fixture".into(),
                group_name: None,
                tags: vec![],
                connection: EnvironmentConnection::Local { socket_path: None },
            },
        )
        .await?;
        let id = &env.id;
        let remote = Remote(AtomicUsize::new(0));
        let slot = ctx.runtime.host_os_cache(id);
        let check = || resolve_and_cache(&ctx, id, slot.clone(), &remote, "Linux", "linux", "");
        let (first, second) = tokio::join!(check(), check());
        assert_eq!(first, second);
        assert_eq!(first.as_ref().unwrap().id, "openwrt");
        assert_eq!(list_environments(&ctx).await?[0].host_os, first);
        ctx.runtime.connection_changed(id);
        let current = ctx.runtime.host_os_cache(id);
        resolve_and_cache(&ctx, id, current.clone(), &remote, "Debian", "linux", "").await;
        resolve_and_cache(&ctx, id, slot, &remote, "Ubuntu", "linux", "").await;
        assert_eq!(list_environments(&ctx).await?[0].host_os.as_ref().unwrap().id, "debian");
        assert_eq!(remote.0.load(Ordering::Relaxed), 1);
        resolve_and_cache(&ctx, id, current, &remote, "Linux", "linux", "").await;
        assert_eq!(remote.0.load(Ordering::Relaxed), 2);
        Ok(())
    }

    fn docker(name: &str) -> HostOsInfo {
        detect_host_os(&HostOsSignals {
            docker_os: name,
            ..Default::default()
        })
        .unwrap()
    }

    #[test]
    fn linux_names_and_release_ids_precede_family_hints() {
        for (docker_os, release_id, expected) in [
            ("Ubuntu 24.04.1 LTS", "ubuntu", "ubuntu"),
            ("Debian GNU/Linux 12", "debian", "debian"),
            ("Rocky Linux 9", "rocky", "rockylinux"),
            ("AlmaLinux 9", "almalinux", "almalinux"),
            ("CentOS Stream 9", "centos", "centos"),
            ("Fedora Linux 41", "fedora", "fedora"),
            ("Kali GNU/Linux Rolling", "kali", "kalilinux"),
            ("Linux Mint 22", "linuxmint", "linuxmint"),
            ("Pop!_OS 22.04", "pop", "popos"),
            ("deepin 23", "deepin", "deepin"),
            ("MX Linux", "mx", "mxlinux"),
            ("Manjaro Linux", "manjaro", "manjaro"),
            ("EndeavourOS", "endeavouros", "endeavouros"),
            ("Arch Linux", "arch", "archlinux"),
            ("Alpine Linux", "alpine", "alpinelinux"),
            ("openSUSE Leap", "opensuse-leap", "opensuse"),
            ("SUSE Linux Enterprise Server", "sles", "suse"),
            ("Red Hat Enterprise Linux", "rhel", "redhat"),
            ("NixOS", "nixos", "nixos"),
            ("Gentoo Linux", "gentoo", "gentoo"),
            ("Void Linux", "void", "voidlinux"),
            ("Slackware Linux", "slackware", "slackware"),
        ] {
            let result = docker(docker_os);
            assert_eq!(result.id, expected);
            assert_eq!(result.name, docker_os);
            let release = format!("ID='{release_id}'\nID_LIKE=\"debian rhel arch suse\"");
            let from_release = detect_host_os(&HostOsSignals {
                os_release: Some(&release),
                ..Default::default()
            })
            .unwrap();
            assert_eq!(from_release.id, expected, "{release}");
        }
        assert_eq!(docker("MX appliance Linux").id, "linux");
        assert_eq!(docker("Linux aarch64").id, "linux");
    }

    #[test]
    fn release_precedence_and_escaped_name() {
        let mut signals = HostOsSignals {
            docker_os: "Debian",
            ..Default::default()
        };
        parse_probe(
            "__OS_RELEASE__\nID=derivative\nPRETTY_NAME=\"Ubuntu \\\"Jammy\\\" LTS\"\nID_LIKE=debian\n",
            &mut signals,
        );
        let result = detect_host_os(&signals).unwrap();
        assert_eq!(result.id, "ubuntu");
        assert_eq!(result.name, "Ubuntu \"Jammy\" LTS");
        signals.os_release = Some("ID=rocky\nPRETTY_NAME=Linux\nID_LIKE=rhel");
        assert_eq!(detect_host_os(&signals).unwrap().id, "rockylinux");
        signals.os_release = Some("ID=derivative\nID_LIKE=rhel");
        assert_eq!(detect_host_os(&signals).unwrap().id, "debian");
        signals.docker_os = "Linux";
        assert_eq!(detect_host_os(&signals).unwrap().id, "redhat");
    }

    #[test]
    fn appliances_and_bsd_take_precedence_over_generic_labels() {
        for (label, id) in [
            ("DSM 7.2", "synology"),
            ("Synology NAS", "synology"),
            ("QuTS hero", "qnap"),
            ("TrueNAS SCALE Debian", "truenas"),
            ("Unraid", "unraid"),
            ("Proxmox VE", "proxmox"),
            ("OpenWrt 23.05.3", "openwrt"),
            ("ImmortalWrt", "openwrt"),
            ("iStoreOS", "openwrt"),
            ("LEDE", "openwrt"),
            ("OPNsense FreeBSD", "opnsense"),
            ("pfSense FreeBSD", "pfsense"),
            ("Talos Linux", "talos"),
            ("Raspberry Pi OS Debian", "raspberrypi"),
            ("Raspbian GNU/Linux", "raspberrypi"),
            ("FreeBSD 14", "freebsd"),
            ("OpenBSD", "openbsd"),
            ("NetBSD", "netbsd"),
        ] {
            assert_eq!(docker(label).id, id, "{label}");
        }
        let mut signals = HostOsSignals {
            docker_os: "Debian GNU/Linux",
            kernel_version: "6.8.12-4-pve",
            ..Default::default()
        };
        assert_eq!(detect_host_os(&signals).unwrap().id, "proxmox");
        signals.kernel_version = "";
        signals.os_release = Some("ID=raspbian\nID_LIKE=debian");
        assert_eq!(detect_host_os(&signals).unwrap().id, "raspberrypi");
        signals.os_release = Some("ID=openwrt\nPRETTY_NAME='OpenWrt 23.05.3'");
        assert_eq!(detect_host_os(&signals).unwrap().name, "OpenWrt 23.05.3");
    }

    #[test]
    fn probe_handles_partial_and_combined_sections() {
        let mut signals = HostOsSignals::default();
        parse_probe(
            "__OS_RELEASE__\nID=debian\n\n__SYNOLOGY__\nproductversion=\"7.2\"\n\n__QNAP__\n__UNRAID__\nversion='6.12.2'\n",
            &mut signals,
        );
        assert_eq!(signals.os_release, Some("ID=debian"));
        assert_eq!(detect_host_os(&signals).unwrap().name, "Synology DSM 7.2");
        signals.synology_version = None;
        assert_eq!(detect_host_os(&signals).unwrap().id, "qnap");
        signals.has_qnap_conf = false;
        assert_eq!(detect_host_os(&signals).unwrap().name, "Unraid 6.12.2");
        let mut partial = HostOsSignals::default();
        parse_probe("__QNAP__", &mut partial);
        assert_eq!(detect_host_os(&partial).unwrap().name, "QNAP");
        assert_eq!(partial.os_release, None);
    }

    #[test]
    fn desktop_runtime_identifies_the_host_only_for_local_connections() {
        for docker_os in ["Docker Desktop", "OrbStack", "Rancher Desktop", "Lima", "Colima"] {
            for (local_target_os, label) in [("macos", "macOS"), ("windows", "Windows")] {
                let mut signals = HostOsSignals {
                    docker_os,
                    docker_os_type: "linux",
                    is_local: true,
                    local_target_os,
                    ..Default::default()
                };
                let local = detect_host_os(&signals).unwrap();
                assert_eq!(local.id, local_target_os);
                assert_eq!(local.name, format!("{label} · {docker_os}"));
                signals.is_local = false;
                let expected = if docker_os == "Rancher Desktop" {
                    "rancher"
                } else {
                    "docker"
                };
                assert_eq!(detect_host_os(&signals).unwrap().id, expected);
            }
        }
    }

    #[test]
    fn unknown_platform_and_generic_labels() {
        assert!(detect_host_os(&HostOsSignals::default()).is_none());
        for docker_os in ["", "(unknown)", "N/A", "Linux"] {
            let mut signals = HostOsSignals {
                docker_os,
                docker_os_type: "LINUX",
                ..Default::default()
            };
            let detected = detect_host_os(&signals).unwrap();
            assert_eq!(detected.id, "linux");
            assert_eq!(detected.name, "Linux");
            signals.docker_os_type = "Windows";
            assert_eq!(detect_host_os(&signals).unwrap().id, "windows");
            signals.docker_os_type = "linux";
            signals.is_local = true;
            signals.local_target_os = "macos";
            assert_eq!(detect_host_os(&signals).unwrap().name, "macOS");
        }
    }
}
