use std::{net::Ipv6Addr, sync::Arc};

use russh::{
    Error as RusshError, client,
    keys::{
        self, HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKey,
        agent::{AgentIdentity, client::AgentClient},
        load_secret_key,
    },
};
use tokio::time::timeout;

use super::{
    KnownHosts, SshPool,
    ssh_config::{SshConfigHost, expand_home, list_ssh_config_hosts},
};
use crate::{
    AppError, AppResult,
    features::environments::types::{EnvironmentConnection, SshAuthMethod, SshProxy},
    transport::BoxedHijackIo,
};

use crate::config::timeouts::{SSH_CONNECT_TIMEOUT as CONNECT_TIMEOUT, SSH_KEEPALIVE_INTERVAL, SSH_SOCKET_IO_TIMEOUT};

#[derive(Debug, PartialEq, Eq)]
pub struct JumpHost {
    pub host: String,
    pub port: Option<u16>,
    pub user: Option<String>,
}

fn invalid_jump() -> AppError {
    AppError::validation("ssh.proxy_jump_invalid")
}

pub fn parse_proxy_jump(spec: &str) -> AppResult<Vec<JumpHost>> {
    spec.split(',')
        .map(|raw| {
            let raw = raw.trim();
            if raw.is_empty() || raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
                return Err(invalid_jump());
            }
            let (user, target) = match raw.split_once('@') {
                Some((user, target)) if !user.is_empty() && !user.contains([':', '/', '[', ']']) => {
                    (Some(user.to_owned()), target)
                }
                Some(_) => return Err(invalid_jump()),
                None => (None, raw),
            };
            let (host, port) = if let Some(ip) = target.strip_prefix('[') {
                let (ip, rest) = ip.split_once(']').ok_or_else(invalid_jump)?;
                ip.parse::<Ipv6Addr>().map_err(|_| invalid_jump())?;
                (
                    ip,
                    if rest.is_empty() {
                        None
                    } else {
                        Some(rest.strip_prefix(':').ok_or_else(invalid_jump)?)
                    },
                )
            } else {
                let (host, port) = target.split_once(':').map_or((target, None), |(h, p)| (h, Some(p)));
                if host.is_empty()
                    || host.starts_with('-')
                    || !host
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, '.' | '-' | '_'))
                {
                    return Err(invalid_jump());
                }
                (host, port)
            };
            let port = port
                .map(|s| {
                    s.parse::<u16>()
                        .ok()
                        .filter(|p| *p > 0 && !s.starts_with('+'))
                        .ok_or_else(invalid_jump)
                })
                .transpose()?;
            Ok(JumpHost {
                host: host.into(),
                port,
                user,
            })
        })
        .collect()
}

struct Target {
    host: String,
    port: u16,
    user: String,
    auth: SshAuthMethod,
}

impl JumpHost {
    fn resolve(self, configs: &[SshConfigHost], user: &str, auth: &SshAuthMethod) -> Target {
        let config = configs.iter().find(|c| c.alias.eq_ignore_ascii_case(&self.host));
        let identity = config.and_then(|c| c.identity_file.as_ref());
        let auth = match identity {
            Some(path) => {
                let passphrase = match auth {
                    SshAuthMethod::KeyFile {
                        key_path, passphrase, ..
                    } if expand_home(key_path) == *path => passphrase.clone(),
                    _ => None,
                };
                SshAuthMethod::KeyFile {
                    key_path: path.clone(),
                    has_passphrase: passphrase.is_some(),
                    passphrase,
                }
            }
            None => auth.clone(),
        };
        Target {
            host: config.and_then(|c| c.hostname.clone()).unwrap_or(self.host),
            port: self.port.or_else(|| config.and_then(|c| c.port)).unwrap_or(22),
            user: self
                .user
                .or_else(|| config.and_then(|c| c.user.clone()))
                .unwrap_or_else(|| user.into()),
            auth,
        }
    }
}

#[derive(Debug)]
pub(super) enum HandshakeError<T> {
    Protocol(RusshError),
    Rejected(T),
}

impl<T> From<RusshError> for HandshakeError<T> {
    fn from(error: RusshError) -> Self {
        Self::Protocol(error)
    }
}

struct ProbeHandler;

impl client::Handler for ProbeHandler {
    type Error = HandshakeError<String>;

    async fn check_server_key(&mut self, key: &keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let keys::PublicKeyOrCertificate::PublicKey { key, .. } = key else {
            return Ok(false);
        };
        // Stop the probe before authentication and without changing trust.
        Err(HandshakeError::Rejected(key.fingerprint(HashAlg::Sha256).to_string()))
    }
}

pub(super) struct VerifyHandler {
    host: String,
    port: u16,
    known_hosts: Arc<KnownHosts>,
}

impl client::Handler for VerifyHandler {
    type Error = HandshakeError<AppError>;

    async fn check_server_key(&mut self, key: &keys::PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let keys::PublicKeyOrCertificate::PublicKey { key, .. } = key else {
            return Ok(false);
        };
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        self.known_hosts
            .verify(&self.host, self.port, &fingerprint)
            .await
            .map_err(HandshakeError::Rejected)?;
        Ok(true)
    }
}

pub(super) type Handle = client::Handle<VerifyHandler>;

fn connect_timeout(host: &str, port: u16) -> AppError {
    AppError::timeout("ssh.connect_timeout")
        .param("host", host)
        .param("port", port)
        .retryable(true)
}

fn map_ssh_connect_error(host: &str, port: u16, error: RusshError) -> AppError {
    use std::io::ErrorKind;

    match error {
        RusshError::ConnectionTimeout => connect_timeout(host, port).with_source(error),
        RusshError::KeepaliveTimeout | RusshError::InactivityTimeout => AppError::timeout("ssh.connection_lost")
            .with_source(error)
            .retryable(true),
        RusshError::NoCommonAlgo { kind, ours, theirs } => AppError::unavailable("ssh.no_common_algo").with_detail(
            format!("{kind:?} - client: {}; server: {}", ours.join(", "), theirs.join(", ")),
        ),
        RusshError::WrongServerSig | RusshError::KeyChanged { .. } | RusshError::UnknownKey => {
            AppError::auth("ssh.host_key_verification_failed").with_detail(error.to_string())
        }
        RusshError::NoAuthMethod | RusshError::UnsupportedAuthMethod => {
            AppError::auth("ssh.auth_method_unsupported").with_detail(error.to_string())
        }
        RusshError::CouldNotReadKey => AppError::validation("ssh.key_parse_failed"),
        RusshError::InvalidConfig(_) => AppError::validation("ssh.config_invalid").with_detail(error.to_string()),
        RusshError::Kex
        | RusshError::KexInit
        | RusshError::PacketAuth
        | RusshError::DecryptionError
        | RusshError::StrictKeyExchangeViolation { .. } => AppError::unavailable("ssh.handshake_failed")
            .with_detail(error.to_string())
            .retryable(true),
        RusshError::Disconnect | RusshError::HUP => AppError::unavailable("ssh.disconnected")
            .with_detail(error.to_string())
            .retryable(true),
        RusshError::NotAuthenticated => AppError::auth("ssh.not_authenticated"),
        RusshError::IO(io_error) => {
            let base = match io_error.kind() {
                ErrorKind::ConnectionRefused => AppError::unavailable("ssh.connection_refused").retryable(true),
                ErrorKind::TimedOut => connect_timeout(host, port),
                ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted | ErrorKind::NotConnected => {
                    AppError::unavailable("ssh.connection_interrupted").retryable(true)
                }
                ErrorKind::AddrNotAvailable | ErrorKind::AddrInUse => AppError::validation("ssh.address_invalid"),
                _ => AppError::unavailable("ssh.connect_failed").retryable(true),
            };
            base.with_detail(io_error.to_string())
        }
        other => AppError::unavailable("ssh.connect_failed")
            .with_detail(other.to_string())
            .retryable(true),
    }
}

pub async fn probe_host_key(
    pool: &SshPool,
    host: &str,
    port: u16,
    connection: Option<&EnvironmentConnection>,
) -> AppResult<String> {
    let route = match connection {
        Some(
            connection @ EnvironmentConnection::Ssh {
                host: saved,
                port: saved_port,
                ..
            },
        ) if saved.eq_ignore_ascii_case(host) && *saved_port == port => {
            let (_, route) = prepare_route(connection, pool).await?;
            Some(route)
        }
        Some(_) => return Err(AppError::validation("environment.invalid_config")),
        None => None,
    };
    let probe = async {
        let stream = match route {
            Some(route) => route.stream(host, port).await?,
            None => None,
        };
        Ok::<_, AppError>(match stream {
            Some(stream) => client::connect_stream(Arc::default(), stream, ProbeHandler).await,
            None => client::connect(Arc::default(), (host, port), ProbeHandler).await,
        })
    };
    match timeout(CONNECT_TIMEOUT, probe)
        .await
        .map_err(|error| connect_timeout(host, port).with_source(error))??
    {
        Err(HandshakeError::Rejected(fingerprint)) => Ok(fingerprint),
        Err(HandshakeError::Protocol(e)) => Err(map_ssh_connect_error(host, port, e)),
        Ok(_) => Err(AppError::internal("ssh.host_key_probe_failed")),
    }
}

async fn load_key(path: &str, passphrase: Option<String>) -> AppResult<PrivateKey> {
    let key_path = expand_home(path);
    tokio::task::spawn_blocking(move || {
        load_secret_key(&key_path, passphrase.as_deref()).map_err(|error| {
            match error {
                keys::Error::IO(_) => AppError::validation("ssh.key_not_found").param("path", key_path),
                keys::Error::KeyIsEncrypted => AppError::auth("ssh.passphrase_required"),
                _ if passphrase.is_some() => AppError::auth("ssh.key_decryption_failed"),
                _ => AppError::validation("ssh.key_read_failed"),
            }
            .with_source(error)
        })
    })
    .await?
}

async fn rsa_hash(handle: &Handle, key: &PublicKey) -> AppResult<Option<HashAlg>> {
    if !key.algorithm().is_rsa() {
        return Ok(None);
    }
    handle
        .best_supported_rsa_hash()
        .await
        .map(Option::flatten)
        .map_err(|e| AppError::internal("ssh.rsa_probe_failed").with_source(e))
}

async fn agent_auth(handle: &mut Handle, user: &str) -> AppResult<client::AuthResult> {
    #[cfg(unix)]
    let agent = AgentClient::connect_env().await;
    #[cfg(windows)]
    let agent = AgentClient::connect_named_pipe(
        std::env::var_os("SSH_AUTH_SOCK").unwrap_or_else(|| r"\\.\pipe\openssh-ssh-agent".into()),
    )
    .await;
    let mut agent = agent.map_err(|e| AppError::unavailable("ssh.agent_unavailable").with_source(e))?;
    authenticate_identities(handle, user, &mut agent).await
}

async fn authenticate_identities(
    handle: &mut Handle,
    user: &str,
    agent: &mut AgentClient<impl keys::agent::client::AgentStream + Unpin + Send>,
) -> AppResult<client::AuthResult> {
    let identities = agent
        .request_identities()
        .await
        .map_err(|e| AppError::unavailable("ssh.agent_unavailable").with_source(e))?;
    let mut last_result = None;
    for identity in identities {
        let hash = rsa_hash(handle, &identity.public_key()).await?;
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => handle.authenticate_publickey_with(user, key, hash, agent).await,
            AgentIdentity::Certificate { certificate, .. } => {
                handle
                    .authenticate_certificate_with(user, certificate, hash, agent)
                    .await
            }
        }
        .map_err(|e| AppError::auth("ssh.public_key_auth_failed").with_source(e))?;
        if result.success() {
            return Ok(result);
        }
        last_result = Some(result);
    }
    last_result.ok_or_else(|| AppError::auth("ssh.auth_incomplete").with_detail("SSH agent returned no identities"))
}

async fn authenticate(handle: &mut Handle, user: &str, auth: SshAuthMethod) -> AppResult<()> {
    let result = match auth {
        SshAuthMethod::Password { password } => handle
            .authenticate_password(user, password.unwrap_or_default())
            .await
            .map_err(|e| AppError::auth("ssh.password_auth_failed").with_source(e))?,
        SshAuthMethod::KeyFile {
            key_path, passphrase, ..
        } => {
            let key = load_key(&key_path, passphrase).await?;
            let hash = rsa_hash(handle, key.public_key()).await?;
            handle
                .authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await
                .map_err(|e| AppError::auth("ssh.public_key_auth_failed").with_source(e))?
        }
        SshAuthMethod::Agent => agent_auth(handle, user).await?,
    };
    if let client::AuthResult::Failure {
        remaining_methods,
        partial_success,
    } = result
    {
        let methods: Vec<&str> = remaining_methods.iter().map(Into::into).collect();
        return Err(AppError::auth("ssh.auth_incomplete").with_detail(format!(
            "SSH authentication incomplete (partial success: {partial_success}, remaining methods: [{}])",
            methods.join(", ")
        )));
    }
    Ok(())
}

struct Route<'a> {
    pool: &'a SshPool,
    proxy: &'a SshProxy,
    outer: Option<Handle>,
}

impl Route<'_> {
    async fn stream(&self, host: &str, port: u16) -> AppResult<Option<BoxedHijackIo>> {
        let Some(outer) = &self.outer else {
            return self.pool.dialer.dial(self.proxy, host, port).await;
        };
        let channel = outer
            .channel_open_direct_tcpip(host, u32::from(port), "127.0.0.1", 0)
            .await
            .map_err(|e| AppError::unavailable("ssh.channel_open_failed").with_source(e))?;
        Ok(Some(Box::pin(channel.into_stream())))
    }
}

async fn connect_hop(target: Target, route: &Route<'_>) -> AppResult<Handle> {
    let Target { host, port, user, auth } = target;
    let mut config = client::Config::default();
    config.inactivity_timeout = Some(SSH_SOCKET_IO_TIMEOUT);
    config.keepalive_interval = Some(SSH_KEEPALIVE_INTERVAL);
    config.keepalive_max = 4;
    let config = Arc::new(config);
    let handler = VerifyHandler {
        host: host.clone(),
        port,
        known_hosts: route.pool.known_hosts.clone(),
    };
    let handshake = async {
        let mut handle = if let Some(stream) = route.stream(&host, port).await? {
            client::connect_stream(config, stream, handler).await
        } else {
            client::connect(config, (host.as_str(), port), handler).await
        }
        .map_err(|err| match err {
            HandshakeError::Rejected(e) => e,
            HandshakeError::Protocol(e) => map_ssh_connect_error(&host, port, e),
        })?;
        authenticate(&mut handle, &user, auth).await?;
        Ok(handle)
    };
    timeout(CONNECT_TIMEOUT, handshake)
        .await
        .map_err(|error| connect_timeout(&host, port).with_source(error))?
}

async fn prepare_route<'a>(connection: &'a EnvironmentConnection, pool: &'a SshPool) -> AppResult<(Target, Route<'a>)> {
    let EnvironmentConnection::Ssh {
        host,
        port,
        username,
        auth,
        proxy,
        proxy_jump,
        ..
    } = connection
    else {
        return Err(AppError::validation("environment.invalid_config"));
    };
    let mut route = Route {
        pool,
        proxy,
        outer: None,
    };
    if let Some(spec) = proxy_jump.as_deref().filter(|s| !s.trim().is_empty()) {
        let jumps = parse_proxy_jump(spec)?;
        let configs = list_ssh_config_hosts().await?;
        for jump in jumps {
            let target = jump.resolve(&configs, username, auth);
            // Each ChannelStream retains the sender of its parent session.
            route.outer = Some(connect_hop(target, &route).await?);
        }
    }
    let target = Target {
        host: host.clone(),
        port: *port,
        user: username.clone(),
        auth: auth.clone(),
    };
    Ok((target, route))
}

pub(super) async fn connect(connection: &EnvironmentConnection, pool: &SshPool) -> AppResult<Handle> {
    let (target, route) = prepare_route(connection, pool).await?;
    connect_hop(target, &route).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refused_ssh_connections_are_retryable() {
        let error = map_ssh_connect_error(
            "host",
            22,
            RusshError::IO(std::io::Error::from(std::io::ErrorKind::ConnectionRefused)),
        );

        assert_eq!(error.code, "ssh.connection_refused");
        assert!(error.retryable);
    }

    #[test]
    fn ssh_timeout_preserves_the_protocol_error() {
        let error = map_ssh_connect_error("host", 22, RusshError::ConnectionTimeout);
        assert_eq!(error.code, "ssh.connect_timeout");
        assert_eq!(error.detail, Some(RusshError::ConnectionTimeout.to_string()));
    }

    #[test]
    fn jumps_use_explicit_then_alias_then_environment_defaults() {
        let auth = SshAuthMethod::Agent;
        let single = parse_proxy_jump("jump")
            .unwrap()
            .pop()
            .unwrap()
            .resolve(&[], "alice", &auth);
        assert_eq!(
            (single.host.as_str(), single.port, single.user.as_str()),
            ("jump", 22, "alice")
        );
        let configs = crate::ssh::ssh_config::parse_ssh_config(
            "Host gw\nHostName example.com\nUser bob\nPort 2200\nIdentityFile /keys/bob",
        );
        let mut jumps = parse_proxy_jump("gw, root@gw:23,joe@[::1]:2222,[2001:db8::1]")
            .unwrap()
            .into_iter();
        let alias = jumps.next().unwrap().resolve(&configs, "alice", &auth);
        assert_eq!(
            (alias.host.as_str(), alias.port, alias.user.as_str()),
            ("example.com", 2200, "bob")
        );
        assert!(matches!(alias.auth,SshAuthMethod::KeyFile{key_path,..} if key_path=="/keys/bob"));
        let explicit = jumps.next().unwrap().resolve(&configs, "alice", &auth);
        assert_eq!((explicit.port, explicit.user.as_str()), (23, "root"));
        let ip = jumps.next().unwrap();
        assert_eq!(
            ip,
            JumpHost {
                host: "::1".into(),
                user: Some("joe".into()),
                port: Some(2222)
            }
        );
        assert_eq!(jumps.next().unwrap().host, "2001:db8::1");
        assert!(jumps.next().is_none());
    }

    #[test]
    fn rejects_malformed_jumps() {
        for spec in [
            "",
            "abc,",
            "a,,b",
            "@jump",
            "u@",
            "a@b@c",
            "host:",
            "host:0",
            "host:+1",
            "h:65536",
            "h:p",
            "a b",
            "[bad]",
            "[::1]x",
            "[::1",
            "::1",
            "[::]:0",
            "ssh://host",
            ":22",
        ] {
            assert_eq!(
                parse_proxy_jump(spec).unwrap_err().code,
                "ssh.proxy_jump_invalid",
                "{spec}"
            );
        }
    }

    #[tokio::test]
    async fn agent_tries_another_identity_after_rejection() -> AppResult<()> {
        use russh::server::{self, Auth};
        struct AcceptSecond(Option<PublicKey>);
        impl server::Handler for AcceptSecond {
            type Error = russh::Error;

            async fn auth_publickey(
                &mut self,
                _: &str,
                key: server::VerifiedPublicKey<'_>,
            ) -> Result<Auth, Self::Error> {
                let key = key.public_key;
                if self.0.as_ref().is_some_and(|first| first != key) {
                    return Ok(Auth::Accept);
                }
                self.0 = Some(key.clone());
                Ok(Auth::reject())
            }
        }

        let generate = || PrivateKey::random(&mut rand::rng(), keys::Algorithm::Ed25519).unwrap();
        let (socket, peer) = tokio::io::duplex(8192);
        let sockets = futures_util::stream::iter([Ok(peer)]);
        tokio::spawn(keys::agent::server::serve(sockets, ()));
        let mut agent = AgentClient::connect(socket);
        for _ in 0..2 {
            agent.add_identity(&generate(), &[]).await.unwrap();
        }
        let key = generate();
        let dir = tempfile::tempdir()?;
        let hosts = KnownHosts::new(crate::db::init_pool(dir.path()).await?, crate::state::AppEvents::mock());
        hosts
            .trust("test", 22, &key.public_key().fingerprint(HashAlg::Sha256).to_string())
            .await?;
        let mut config = server::Config::default();
        config.keys = vec![key];
        config.auth_rejection_time = std::time::Duration::ZERO;
        let config = Arc::new(config);
        let (socket, peer) = tokio::io::duplex(8192);
        tokio::spawn(async move {
            let session = server::run_stream(config, peer, AcceptSecond(None)).await.unwrap();
            let _ = session.await;
        });
        let handler = VerifyHandler {
            host: "test".into(),
            port: 22,
            known_hosts: Arc::new(hosts),
        };
        let mut handle = client::connect_stream(Arc::default(), socket, handler).await.unwrap();
        assert!(
            authenticate_identities(&mut handle, "user", &mut agent)
                .await?
                .success()
        );
        Ok(())
    }

    #[tokio::test]
    async fn encrypted_openssh_private_key() {
        let key = PrivateKey::random(&mut rand::rng(), keys::Algorithm::Ed25519).unwrap();
        let encrypted = key.encrypt(&mut rand::rng(), "correct").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("identity");
        encrypted
            .write_openssh_file(&path, keys::ssh_key::LineEnding::LF)
            .unwrap();
        let path = path.to_str().unwrap();
        assert_eq!(
            load_key(path, Some("correct".into())).await.unwrap().public_key(),
            key.public_key()
        );
        assert_eq!(load_key(path, None).await.unwrap_err().code, "ssh.passphrase_required");
        assert_eq!(
            load_key(path, Some("wrong".into())).await.unwrap_err().code,
            "ssh.key_decryption_failed"
        );
    }
}
