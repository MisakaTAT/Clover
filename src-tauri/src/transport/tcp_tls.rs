use std::sync::Arc;

use async_trait::async_trait;
use rustls::{
    ClientConfig, DigitallySignedStruct, RootCertStore, SignatureScheme,
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::{self, WebPkiSupportedAlgorithms},
    pki_types::{CertificateDer, ServerName, UnixTime},
};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;

use super::{BoxedHijackIo, DockerConnector, DockerEndpoint, HttpTransport};
use crate::{AppError, AppResult, config::timeouts::DOCKER_TCP_CONNECT_TIMEOUT};

pub type TcpTlsDockerTransport = HttpTransport<TcpConnector>;

pub struct TcpConnector {
    host: String,
    port: u16,
    authority: String,
    tls: Option<(TlsConnector, ServerName<'static>)>,
}

impl TcpTlsDockerTransport {
    pub fn new(
        endpoint: DockerEndpoint,
        tls_verify: bool,
        ca_cert_pem: Option<&str>,
        client_cert_pem: Option<&str>,
        client_key_pem: Option<&str>,
    ) -> AppResult<Self> {
        Ok(Self::from_connector(TcpConnector::new(
            endpoint,
            tls_verify,
            ca_cert_pem,
            client_cert_pem,
            client_key_pem,
        )?))
    }
}

fn invalid() -> AppError {
    AppError::validation("environment.invalid_config")
}

impl TcpConnector {
    pub(super) fn new(
        endpoint: DockerEndpoint,
        verify: bool,
        ca: Option<&str>,
        cert: Option<&str>,
        key: Option<&str>,
    ) -> AppResult<Self> {
        let DockerEndpoint::Tcp { host, port, tls } = endpoint else {
            return Err(invalid());
        };
        let authority = if host.contains(':') {
            format!("[{host}]:{port}")
        } else {
            format!("{host}:{port}")
        };
        let tls = if tls {
            let name = ServerName::try_from(host.clone()).map_err(|_| invalid())?;
            let config = tls_config(verify, ca, cert, key)?;
            Some((TlsConnector::from(Arc::new(config)), name))
        } else {
            None
        };
        Ok(Self {
            host,
            port,
            authority,
            tls,
        })
    }

    async fn open(&self) -> AppResult<BoxedHijackIo> {
        let failed = |err| {
            AppError::unavailable("docker.tcp_open_failed")
                .with_source(err)
                .retryable(true)
        };
        let stream = TcpStream::connect((self.host.as_str(), self.port))
            .await
            .map_err(failed)?;
        match &self.tls {
            Some((connector, name)) => Ok(Box::pin(connector.connect(name.clone(), stream).await.map_err(failed)?)),
            None => Ok(Box::pin(stream)),
        }
    }
}

#[async_trait]
impl DockerConnector for TcpConnector {
    async fn connect(&self) -> AppResult<BoxedHijackIo> {
        tokio::time::timeout(DOCKER_TCP_CONNECT_TIMEOUT, self.open())
            .await
            .map_err(|error| {
                AppError::timeout("docker.request_timeout")
                    .with_source(error)
                    .retryable(true)
            })?
    }

    fn authority(&self) -> &str {
        &self.authority
    }
}

fn certificates(pem: &str) -> AppResult<Vec<CertificateDer<'static>>> {
    let certs = rustls_pemfile::certs(&mut pem.as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid())?;
    if certs.is_empty() {
        return Err(invalid());
    }
    Ok(certs)
}

pub(super) fn tls_config(
    verify: bool,
    ca: Option<&str>,
    cert: Option<&str>,
    key: Option<&str>,
) -> AppResult<ClientConfig> {
    let provider = crypto::aws_lc_rs::default_provider();
    let algorithms = provider.signature_verification_algorithms;
    let builder = ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|e| invalid().with_source(e))?;
    let builder = if verify {
        let mut roots = RootCertStore::empty();
        if let Some(ca) = ca {
            for cert in certificates(ca)? {
                roots.add(cert).map_err(|e| invalid().with_source(e))?;
            }
        } else {
            roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        }
        if roots.is_empty() {
            return Err(invalid());
        }
        builder.with_root_certificates(roots)
    } else {
        builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(UnverifiedServer(algorithms)))
    };
    match (cert, key) {
        (None, None) => Ok(builder.with_no_client_auth()),
        (Some(cert), Some(key)) => {
            let key = rustls_pemfile::private_key(&mut key.as_bytes())
                .map_err(|_| invalid())?
                .ok_or_else(invalid)?;
            builder
                .with_client_auth_cert(certificates(cert)?, key)
                .map_err(|e| invalid().with_source(e))
        }
        _ => Err(invalid()),
    }
}

/// Explicit tls_verify=false skips trust/name checks. Rustls still verifies handshake signatures.
#[derive(Debug)]
struct UnverifiedServer(WebPkiSupportedAlgorithms);
impl ServerCertVerifier for UnverifiedServer {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        crypto::verify_tls12_signature(msg, cert, sig, &self.0)
    }
    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        crypto::verify_tls13_signature(msg, cert, sig, &self.0)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.0.supported_schemes()
    }
}
