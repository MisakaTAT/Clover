<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" alt="Clover Logo" width="88" height="88" />
  <h1>Clover</h1>
  <p>Modern, lightweight desktop client for multi-host Docker workflows.</p>

  <p>
    <a href="https://github.com/MisakaTAT/Clover/releases"><img src="https://img.shields.io/github/v/release/MisakaTAT/Clover?include_prereleases&style=flat-square&label=Release" alt="Release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License" /></a>
    <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/Rust-2024-000000?style=flat-square" alt="Rust 2024" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square" alt="React 19" />
  </p>

  <p>
    <strong>English</strong> · <a href="./docs/README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="#download-and-installation">Download</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#screenshots">Screenshots</a> ·
    <a href="#features">Features</a> ·
    <a href="#faq">FAQ</a> ·
    <a href="#local-development">Development</a>
  </p>
</div>

## Why Clover?

Managing Docker across multiple servers usually forces an awkward trade-off: web panels require installing server agents and exposing extra ports, while pure SSH gets tedious the moment you need to check metrics, tail logs, or wire up port tunnels.

Clover is an open-source, cross-platform desktop client (macOS, Windows, Linux) built for developers, ops engineers, and small teams running multiple VPSs, home labs, or multi-environment Docker setups—with nothing to install on your servers.

- **No server agents.** Connect over a local socket, TCP/TLS, or SSH, with full support for `~/.ssh/config` and `ProxyJump`. Organize hosts across environments with groups and tags.
- **Full Docker resource management.** Inspect and manage containers, images, networks, volumes, container files, and Docker Engine configs across all your hosts.
- **Keep your existing Compose setups.** Clover picks up Compose projects already running on a host without moving their working directories or rewriting their config files.
- **GitOPS without giving up control.** See which services are running on each host, which commit each Git-linked stack last synced, and what the next sync will change. Auto-sync a branch in staging, review diffs before deploying to production by hand, and pause auto-sync when rolling back.
- **Quick deploys with 1Panel templates.** Spin up common self-hosted apps using 1Panel templates instead of writing Compose files from scratch.
- **Built-in metrics, logs, and shell.** Watch host and container stats, browse resource topology, stream live logs, and open an interactive terminal without juggling a dozen SSH tabs.
- **Reach private containers without opening ports.** Forward a container port over SSH so your local database client can connect to a remote PostgreSQL instance, with no ports published on the host.
- **Block vulnerable updates with Safe-Pull.** Scan candidate images with Trivy or Grype before replacing running containers so vulnerable builds don't quietly roll out.
- **Backups, schedules, and alerts.** Back up and restore volumes, run scheduled tasks, and route alerts to the notification channels you already use.

## Download and Installation

Choose the package for your operating system and processor. Clover supports English, Simplified Chinese, and Japanese, with in-app update checks. [Download Clover](https://github.com/MisakaTAT/Clover/releases)

| Platform    | Architecture                              | Installer                     |
| ----------- | ----------------------------------------- | ----------------------------- |
| **macOS**   | Apple Silicon (`aarch64`) / Intel (`x64`) | `.dmg`                        |
| **Windows** | `x64` / `ARM64`                           | `setup.exe` (NSIS)            |
| **Linux**   | `x64` / `ARM64`                           | `.AppImage` / `.deb` / `.rpm` |

<details>
<summary>macOS reports that Clover is damaged or the developer cannot be verified</summary>

The current macOS build is self-signed. If you downloaded it from the project’s releases page, move Clover to Applications, run this command in Terminal, and reopen Clover.

```bash
sudo xattr -d com.apple.quarantine /Applications/Clover.app
```

</details>

## Quick Start

1. **Add a host.** Open **Environments** → **Add environment**. Select a detected socket or enter a custom path for local Docker, enter SSH credentials for a remote server, or connect to an existing Docker API endpoint over TCP/TLS.
2. **Verify the connection.** Select **Test connection**. Verify new or changed SSH host fingerprints before accepting them. Save and open the environment to see container status and Docker disk usage on the dashboard.
3. **Manage your first application.** On a local socket or SSH connection, open **Stacks** to adopt an existing Compose project or choose **New stack** to add a configuration. Validate the configuration before deployment and follow the deployment logs.

## Screenshots

<table>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/screenshots/dashboard-en.png"><img src="./docs/screenshots/dashboard-en.png" alt="Host metrics and Docker disk usage" width="100%" /></a><br>
      <strong>Dashboard</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/environments-en.png"><img src="./docs/screenshots/environments-en.png" alt="Docker hosts grouped by environment with running container counts" width="100%" /></a><br>
      <strong>Environments</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/topology-en.png"><img src="./docs/screenshots/topology-en.png" alt="Networks and volumes for the portal stack" width="100%" /></a><br>
      <strong>Network Topology</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/screenshots/gitops-en.png"><img src="./docs/screenshots/gitops-en.png" alt="Repository, branches and stack sync status in staging" width="100%" /></a><br>
      <strong>GitOPS Sync</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/port-forward-en.png"><img src="./docs/screenshots/port-forward-en.png" alt="SSH tunnels, local ports and live traffic across hosts" width="100%" /></a><br>
      <strong>SSH Port Forwarding</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/automation-en.png"><img src="./docs/screenshots/automation-en.png" alt="Scheduled jobs across hosts, recent results and next runs" width="100%" /></a><br>
      <strong>Scheduled Jobs</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/screenshots/containers-en.png"><img src="./docs/screenshots/containers-en.png" alt="Container resource usage" width="100%" /></a><br>
      <strong>Containers</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/stats-en.png"><img src="./docs/screenshots/stats-en.png" alt="CPU, memory, network and disk usage for portal-api-1" width="100%" /></a><br>
      <strong>Container Metrics</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/logs-en.png"><img src="./docs/screenshots/logs-en.png" alt="Live request logs for portal-api-1" width="100%" /></a><br>
      <strong>Container Logs</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/screenshots/images-en.png"><img src="./docs/screenshots/images-en.png" alt="Image tags, available updates and usage" width="100%" /></a><br>
      <strong>Images</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/volumes-en.png"><img src="./docs/screenshots/volumes-en.png" alt="Volume mount paths and attached containers" width="100%" /></a><br>
      <strong>Volumes</strong>
    </td>
    <td align="center" width="33%">
      <a href="./docs/screenshots/compose-en.png"><img src="./docs/screenshots/compose-en.png" alt="Compose editor and environment variables" width="100%" /></a><br>
      <strong>Compose Editor</strong>
    </td>
  </tr>
</table>

## Features

### Support by connection type

| Feature | Local socket | SSH | TCP / TLS |
| --- | --- | --- | --- |
| Containers, images, networks, and volumes | Yes | Yes | Yes |
| Container shell and logs | Yes | Yes | Yes |
| Host metrics and shell | Yes | Yes | — |
| Compose deployment | Local CLI | Remote CLI | — |
| Engine configuration and restart | Linux only | Yes | — |
| Port forwarding | — | Yes | — |
| Image scanning | Scan or import | Scan or import | Import reports |

### Multi-host management and remote access

- **Environments** — Search by name, address, group, or tag. Compare host availability and running container counts in one view. Each host has its own terminal sessions.
- **SSH connections** — Use passwords, private keys, an SSH agent, `ProxyJump`, `~/.ssh/config`, or a custom `DOCKER_HOST`. Review and remove saved host fingerprints.
- **Port forwarding** — Forward container ports or private network services across environments with configurable local bind addresses. Track active connections, transfer rates, and total traffic per rule, and restore selected tunnels on startup.
- **Engine configuration and disk cleanup** — Edit Docker daemon settings and restart the engine on local Linux hosts or over SSH. Inspect Docker disk usage by category and preview reclaimable containers, images, volumes, and build cache before pruning.

### Stacks and GitOPS

- **Compose editor** — Adopt existing host Compose projects in place or create new ones. Edit `compose.yaml` and `.env` side by side, mark sensitive variables, and validate configs before deploying. Build images, redeploy a stack, stream stack or per-service logs, or update, restart, and scale individual services.
- **GitOPS sync** — Choose a repository, branch, and configuration path for each stack. Review synced commits, status, and last sync time, preview pending diffs before syncing, and roll back to previous commits with optional auto-sync pause. Supports public repositories, HTTPS tokens, and SSH keys.
- **App templates** — Deploy applications from a form. Clover includes `1Panel-dev/appstore` and `okxlin/appstore` and supports custom 1Panel-compatible repositories, proxies, and local caching.

### Containers, networks, and storage

- **Container management** — Create containers, inspect raw configuration, recreate or update containers from newer or local images with existing settings, pause or unpause, and run bulk start, stop, and cleanup operations.
- **Networks and volumes** — Create, inspect, remove, and prune networks and volumes. Connect or disconnect containers on a network with optional static IPv4/IPv6 addresses and aliases.
- **Monitoring and diagnostics** — Inspect host load and per-container CPU, memory, network, and disk I/O trends. Investigate failures with Docker events, live logs, process lists, and container shells.
- **Resource topology** — Trace network connections and volume mounts by stack to see which services share resources.
- **Files and backups** — Browse, edit text files inline, create directories, and upload or download files in containers and volumes. Back up and restore volumes with `.tar.gz` archives.

### Images and security policies

- **Image management** — Manage credentials for multiple private registries, check for updates, inspect image layer history, and identify containers using an image. Pull by layer with cancellation, build images from an inline Dockerfile or build-context archive, tag and push images, import and export archives, and clear caches.
- **Vulnerability scans** — Run Trivy or Grype on the host, use a Trivy container, or import JSON reports up to 16 MiB.
- **Safe-Pull** — Set severity and vulnerability count thresholds per environment. When enabled, Clover checks the candidate image’s scan results before replacing a container. If the policy blocks the update, the current container keeps running.

### Automation and alerts

- **Scheduled jobs** — Schedule image update checks, GitOPS syncs, and resource cleanup by environment. Set activity log retention, run jobs on demand, and review output and upcoming runs.
- **Notifications** — Subscribe to unexpected exits, failed health checks, available updates, failed syncs or jobs, and Safe-Pull blocks. Deliver alerts via native desktop notifications, webhooks, Slack, Discord, Feishu, DingTalk, WeCom, or Apprise, with built-in channel tests.
- **Activity logs** — Filter by environment and resource to review what happened, when, and with what result.

### Desktop, proxy, and configuration

- **Command palette and shortcuts** — Switch environments, jump to pages, and run actions from a global command palette. Customize keyboard shortcuts for the command palette, page search, terminal search, and file saving.
- **Terminal and system tray** — Customize xterm.js color themes, system fonts, ligatures, scrollback, terminal search, and WebGL rendering. Close to the system tray to keep tunnels, scheduled jobs, and alert listeners running in the background.
- **Proxy settings** — Configure system, direct, or manual HTTP, HTTPS, and SOCKS5 proxies with authentication and `no_proxy` rules, globally or per module (registries, app templates, app updates, GitOPS, and notifications), with connection testing.
- **Encrypted config backup** — Export and import environments, registries, Git repositories, notification channels, scheduled jobs, proxy settings, template sources, known hosts, and preferences in a passphrase-encrypted `.clover-backup` archive with category selection, preview, and conflict handling.

## FAQ

<details>
<summary><strong>Should I use SSH or TCP/TLS for a remote host?</strong></summary>

Choose SSH for Compose deployments, host metrics, a host shell, or port forwarding. If you already have a Docker API endpoint and primarily manage containers, images, networks, and volumes, connect over TCP. TLS supports custom CAs and mutual authentication.

</details>

<details>
<summary><strong>Docker connects, but Clover cannot find Compose. Where should I check?</strong></summary>

Run `docker compose version` or `docker-compose version` on the machine that handles deployment. A local socket uses Compose on your desktop. SSH uses Compose on the remote host, so check that the command works for the SSH account configured in Clover.

</details>

<details>
<summary><strong>What happens when I quit Clover?</strong></summary>

Docker Engine continues to manage deployed containers. Scheduled jobs, GitOPS polling, alert listeners, and SSH tunnels run in the desktop app and stop when you quit it.

</details>

<details>
<summary><strong>How does Clover store credentials?</strong></summary>

Clover encrypts SSH passwords, key passphrases, TLS private keys, registry and Git credentials, proxy passwords, and notification webhooks locally with AES-256-GCM. The operating system keychain holds the master key.

</details>

## Local Development

Clover is built with Tauri 2, Rust, and React 19.

### Prerequisites

- **Node.js**: 24 (CI uses `24.16.0`)
- **pnpm**: `11.3.0`
- **Rust**: `stable` toolchain (including `rustfmt` and `clippy`)

<details>
<summary>Platform build dependencies</summary>

- **macOS**: Install Xcode Command Line Tools
  ```bash
  xcode-select --install
  ```
- **Linux (Ubuntu / Debian)**:
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    libgtk-3-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    patchelf
  ```
  When packaging on Linux ARM64, also install `libssl-dev`, `libfuse2`, and `xdg-utils`.
- **Windows**: Install Microsoft Visual Studio C++ Build Tools and WebView2 Runtime.

</details>

### Running in Development

Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

All Tauri commands and events are registered in `src-tauri/src/bindings.rs`. Debug builds automatically regenerate `src/types/app-bindings.ts` on startup. To regenerate the bindings without opening the app, run the following command.

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings
```

## Checks and Builds

Run the CI checks from the repository root.

```bash
# Rust formatting, linting, tests, and Specta type binding consistency
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
git diff --exit-code -- src/types/app-bindings.ts

# Frontend architecture boundaries, typecheck, lint, i18n key completeness, and unit tests
pnpm check:architecture
pnpm typecheck
pnpm lint
pnpm check:i18n
pnpm test
```

### Build and release

```bash
# Compile the desktop binary only (no installer bundle)
pnpm tauri build --no-bundle

# Build the full installer for the current platform
pnpm tauri build

# Sync the version across package.json, src-tauri/Cargo.toml, and src-tauri/tauri.conf.json
pnpm release-version <version>
```

## License

This project is open source under the [GNU General Public License v3.0](./LICENSE).
