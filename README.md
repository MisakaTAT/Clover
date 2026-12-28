<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" alt="Clover Logo" width="104" height="104" />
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
    <a href="#features">Features</a> ·
    <a href="#download-and-installation">Download & Installation</a> ·
    <a href="#connection-modes">Connection Modes</a> ·
    <a href="#local-development">Local Development</a> ·
    <a href="#checks-and-builds">Checks & Builds</a> ·
    <a href="https://github.com/MisakaTAT/Clover/releases">Releases</a>
  </p>

  <!-- Screenshot placeholder: uncomment and update the path after adding a dashboard screenshot -->
  <!-- <img src="./docs/screenshots/dashboard.png" alt="Clover dashboard preview" width="880" /> -->
</div>

---

Clover is built with Tauri, Rust, and React. It connects directly to target Docker Engines over a local socket, SSH, or TCP (with optional TLS), **with no agent required on your servers**.

- **Agentless direct connection**: Ready out of the box with no daemon installed on managed hosts. Organize development, staging, and production environments with groups and tags in a single window, with isolated sessions.
- **Encrypted local vault**: SSH passwords and private key passphrases, TLS private keys, registry/Git credentials, and notification webhooks are encrypted on disk with AES-256-GCM, with the master key stored in the OS keychain.
- **Lightweight cross-platform experience**: Runs on Windows, macOS, and Linux, with built-in English, Simplified Chinese, and Japanese interfaces.

## Features

### Containers and Infrastructure

- **Containers and monitoring**: Full lifecycle management (create, recreate from existing config, batch actions, and cleanup), with real-time resource monitoring, streaming log filtering, and a built-in container file browser.
- **Images and private registries**: Layered pull progress with cancellation, tagging, pushing, import/export, update checks, layer history inspection, and cache cleanup. Centrally manage credentials for multiple private registries.
- **Volumes, networks, and topology**: Browse and manage files inside volumes with `.tar.gz` backup and restore; visualize container relationships with a network topology graph; track engine state in real time over a shared event stream.
- **Daemon configuration**: Edit the target host's Docker daemon configuration directly and restart the engine service in local or SSH environments.

### Orchestration, App Templates, and GitOPS

Clover unifies multi-container applications under the **Stack** abstraction, supporting three common deployment workflows:

- **Compose authoring and adoption**: Built-in `compose.yml` and `.env` (with sensitive variable marking) editors with streaming deployment logs. Automatically discover and adopt existing external Compose projects running on the host.
- **App Templates**: Compatible with the 1Panel app repository specification, preconfigured with `1Panel-dev/appstore` and `okxlin/appstore`. Supports custom template repositories, proxies, and local caching, with form-based one-click deployment.
- **GitOPS continuous sync**: Supports public repositories, HTTPS tokens, and SSH key authentication. Bind a Stack to a repository and branch to automatically pull new commits and redeploy on a schedule (or trigger manually).

### Terminal and SSH Port Forwarding

- **Interactive terminal**: Powered by xterm.js, supporting both host terminals (local shell / remote SSH) and container `exec` terminals, with customizable system fonts and appearance.
- **Container-level port forwarding**: Forward remote container internal ports directly to localhost over SSH tunnels (even if not exposed on the host), with automatic recovery on launch and real-time upload/download throughput sampling.

### Image Security, Scheduling, and Alerts

- **Vulnerability scanning and Safe-Pull**: Automatically uses `Trivy` / `Grype` CLIs on the target host and falls back to the `aquasec/trivy` container when not installed; pure TCP or offline environments can import JSON reports (up to 16 MB). Configure per-environment blocking baselines and count thresholds such as `Critical` / `High` — image updates that fail the policy are blocked without affecting running containers.
- **Scheduled tasks and alert auditing**: Run resource cleanup, image update checks, GitOPS sync, and log cleanup on a schedule or on demand. Built-in notification channels include `Webhook`, `Slack`, `Discord`, `Feishu`, `DingTalk`, `WeCom`, and `Apprise`, subscribing to abnormal container exits, unhealthy checks, available image updates, sync/task failures, and Safe-Pull blocks, with a full audit log.

## Download and Installation

Download the installer for your platform from [GitHub Releases](https://github.com/MisakaTAT/Clover/releases). The client includes built-in update checking.

| Platform    | Architecture                              | Installer                     |
| ----------- | ----------------------------------------- | ----------------------------- |
| **macOS**   | Apple Silicon (`aarch64`) / Intel (`x64`) | `.dmg`                        |
| **Windows** | `x64` / `ARM64`                           | `setup.exe` (NSIS)            |
| **Linux**   | `x64` / `ARM64`                           | `.AppImage` / `.deb` / `.rpm` |

> [!TIP]
> **First launch on macOS**: Current builds are self-signed (not notarized by Apple). If macOS warns that the app is "damaged" or that the "developer cannot be verified", move it to Applications and run:
>
> ```bash
> xattr -cr /Applications/Clover.app
> ```

## Connection Modes

Clover automatically enables or hides features that depend on host-level access based on the connection protocol:

| Connection Mode  | Authentication & Access                                                                                |      Host Terminal / Daemon / Port Forwarding      | Vulnerability Scanning                          |
| ---------------- | ------------------------------------------------------------------------------------------------------ | :------------------------------------------------: | ----------------------------------------------- |
| **Local Socket** | Auto-detects common paths or accepts a custom path                                                     | Terminal and daemon supported (no port forwarding) | Local CLI / container fallback / report import  |
| **SSH**          | Password, private key (with passphrase), SSH agent, `ProxyJump`, `~/.ssh/config`, custom `DOCKER_HOST` |                   All supported                    | Remote CLI / container fallback / report import |
| **TCP / TLS**    | Plain TCP, custom CA, or mutual TLS (mTLS)                                                             |                   Not supported                    | JSON scan report import                         |

- Test draft connectivity directly before saving a connection profile. SSH connections include Known Hosts fingerprint verification with a confirmation prompt on first connect or fingerprint changes, plus centralized viewing and cleanup.

> [!NOTE]
> Scheduled task execution, GitOPS polling, alert event listeners, and SSH port forwarding all run inside the local desktop process and are active only while Clover is running.

## Local Development

### Prerequisites

- **Node.js**: 24 (CI uses `24.16.0`)
- **pnpm**: `11.3.0`
- **Rust**: `stable` toolchain (including `rustfmt` and `clippy`)

Platform build dependencies:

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

### Running in Development

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

All Tauri commands and events are registered in `src-tauri/src/bindings.rs`. Debug builds automatically regenerate `src/types/app-bindings.ts` on startup; to regenerate the bindings without launching the app window, run:

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings
```

## Checks and Builds

Before submitting changes, run the same checks used in CI:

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

Local builds and version synchronization:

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
