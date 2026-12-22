# Clover

A cross-platform desktop app for managing Docker with React and Tauri.
Clover connects directly to Docker through a local socket, SSH, or TCP with optional TLS.

## Features

- Monitor environments, resource usage, logs, and live Docker events.
- Manage containers, images, registries, networks, volumes, and files.
- Deploy Compose stacks from local definitions, Git repositories, and app sources.
- Open SSH and container terminals and configure SSH port forwarding.
- Scan images, schedule jobs, and send notifications.

## Desktop architecture

The React WebView calls Rust through Tauri IPC. The desktop process owns the
Docker connections, file transfers, database, and background tasks.

| Location | Responsibility |
| --- | --- |
| `src/app`, `src/layouts`, `src/pages` | App setup, navigation, and page composition |
| `src/features`, `src/shared` | Feature UI, queries, event subscriptions, and native dialogs |
| `src/types/app-bindings.ts` | Generated command, event, and payload types |
| `src-tauri/src/lib.rs`, `src-tauri/src/bindings.rs` | App startup and Specta registration |
| `src-tauri/src/features` | Commands, types, operations, and feature-specific repositories |
| `src-tauri/src/transport`, `docker`, `ssh` | Docker Engine connections and SSH sessions |
| `src-tauri/src/db`, `src-tauri/migrations` | SQLite access and schema |

The app shares one Docker event stream per environment. Each UI subscription
has a separate cancellation ID. Terminals, container logs, and image pulls use
dedicated Tauri channels. SSH port forwarding listens on the configured addresses.

Create a new environment to change a connection target. Renaming or regrouping
an environment preserves its open sessions. Changing authentication settings
closes the affected sessions and leaves other environments alone.

Clover creates `app.db` in the application data directory and stores its
encryption key in the system keyring. This schema starts fresh. Earlier
databases are left untouched. Scheduled jobs, Git polling, and alert delivery
run only while the desktop app is running.

## Requirements

- Node.js 24
- pnpm 11.3.0
- Rust stable
- Platform dependencies required by Tauri

On macOS, install Xcode Command Line Tools.

```bash
xcode-select --install
```

## Development

Start the desktop app from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

Register commands and events in `src-tauri/src/bindings.rs`. Debug builds regenerate
the TypeScript bindings at startup. To regenerate them without opening a window,
run `cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings`.

## Verification and build

```bash
pnpm check:architecture
pnpm typecheck
pnpm lint
pnpm check:i18n
pnpm test
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
pnpm tauri build --no-bundle
```

## License

GPL-3.0 License. See [License here](./LICENSE) for details.
