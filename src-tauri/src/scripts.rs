use base64::{Engine as _, engine::general_purpose::STANDARD};

pub(crate) const SSH_SUDO_SH: &str = include_str!("scripts/ssh_sudo.sh");
pub(crate) const DOCKER_READ_DAEMON_CONFIG_SH: &str = include_str!("scripts/docker_read_daemon_config.sh");
pub(crate) const DOCKER_CHECK_SOCKET_SH: &str = include_str!("scripts/docker_check_socket.sh");
pub(crate) const DOCKER_CHECK_TCP_SH: &str = include_str!("scripts/docker_check_tcp.sh");
pub(crate) const SYSTEM_PRIVILEGED_SH: &str = include_str!("scripts/system_privileged.sh");
pub(crate) const SYSTEM_RESTART_SH: &str = include_str!("scripts/system_restart.sh");
pub(crate) const SYSTEM_WRITE_DAEMON_FROM_TEMP_SH: &str = include_str!("scripts/system_write_daemon_from_temp.sh");

pub(crate) fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

pub(crate) fn sudo_stdin(password: &str) -> Vec<u8> {
    let mut stdin = STANDARD.encode(password).into_bytes();
    stdin.push(b'\n');
    stdin
}
