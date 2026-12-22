use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::Duration;

use super::{DockerEndpoint, parse_docker_host};
use crate::features::environments::types::DetectedLocalSocket;

pub fn detect_local_sockets() -> Vec<DetectedLocalSocket> {
    candidates(
        std::env::var("DOCKER_HOST").ok().as_deref(),
        dirs::home_dir(),
        std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from),
    )
    .into_iter()
    .map(|(path, label)| {
        let (exists, accessible) = probe(&path);
        DetectedLocalSocket {
            path,
            label: label.into(),
            exists,
            accessible,
        }
    })
    .collect()
}

fn candidates(host: Option<&str>, home: Option<PathBuf>, runtime: Option<PathBuf>) -> Vec<(String, &'static str)> {
    let mut paths = Vec::new();
    let mut push = |path: String, label| {
        if !paths.iter().any(|(p, _)| p == &path) {
            paths.push((path, label));
        }
    };
    if let Some(raw) = host.map(str::trim)
        && let Ok(endpoint) = parse_docker_host(raw)
    {
        match endpoint {
            DockerEndpoint::Unix { path } | DockerEndpoint::NamedPipe { path } => push(path, "DOCKER_HOST"),
            DockerEndpoint::Tcp { .. } => push(raw.into(), "DOCKER_HOST"),
        }
    }
    if cfg!(windows) {
        push(r"\\.\pipe\docker_engine".into(), "System Default");
    } else {
        push("/var/run/docker.sock".into(), "System Default");
        if let Some(home) = home {
            for (path, label) in [
                (".orbstack/run/docker.sock", "OrbStack"),
                (".colima/default/docker.sock", "Colima"),
                (".docker/run/docker.sock", "Docker Desktop"),
            ] {
                push(home.join(path).to_string_lossy().into_owned(), label);
            }
        }
        if let Some(dir) = runtime.filter(|p| p.is_absolute()) {
            push(
                dir.join("docker.sock").to_string_lossy().into_owned(),
                "Rootless Docker",
            );
        }
    }
    paths
}

fn probe(path: &str) -> (bool, bool) {
    if let Ok(DockerEndpoint::Tcp { host, port }) = parse_docker_host(path) {
        let connected = (host.as_str(), port).to_socket_addrs().is_ok_and(|mut addrs| {
            addrs.any(|addr| TcpStream::connect_timeout(&addr, Duration::from_millis(250)).is_ok())
        });
        return (connected, connected);
    }
    #[cfg(unix)]
    {
        use std::os::unix::{fs::FileTypeExt, net::UnixStream};
        let path = Path::new(path);
        let socket = path.metadata().is_ok_and(|m| m.file_type().is_socket());
        (path.exists(), socket && UnixStream::connect(path).is_ok())
    }
    #[cfg(windows)]
    {
        use std::fs::OpenOptions;
        match OpenOptions::new().read(true).write(true).open(Path::new(path)) {
            Ok(_) => (true, true),
            Err(e) => (e.kind() != std::io::ErrorKind::NotFound, false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detect_local_sockets_priority_and_deduplication() {
        assert!(!detect_local_sockets().is_empty());
        #[cfg(unix)]
        {
            let paths = candidates(
                Some("unix:///home/me/.docker/run/docker.sock"),
                Some("/home/me".into()),
                Some("/run/user/1".into()),
            );
            assert_eq!(
                paths.iter().map(|(_, l)| *l).collect::<Vec<_>>(),
                ["DOCKER_HOST", "System Default", "OrbStack", "Colima", "Rootless Docker"]
            );
            assert_eq!(paths[4].0, "/run/user/1/docker.sock");
            assert_eq!(candidates(None, Some("/home/me".into()), None)[3].1, "Docker Desktop");
        }
        assert_eq!(
            candidates(Some("tcp://localhost:2375"), None, None)[0].0,
            "tcp://localhost:2375"
        );
    }

    #[test]
    #[cfg(unix)]
    fn detects_live_sockets_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("d");
        let path = path.to_str().unwrap();
        assert_eq!(probe(path), (false, false));
        let listener = std::os::unix::net::UnixListener::bind(path).unwrap();
        assert_eq!(probe(path), (true, true));
        drop(listener);
        assert_eq!(probe(path), (true, false));
    }
}
