<div align="center">
  <img src="../src-tauri/icons/128x128@2x.png" alt="Clover Logo" width="104" height="104" />
  <h1>Clover</h1>
  <p>面向多主机 Docker 工作流的现代轻量桌面客户端</p>

  <p>
    <a href="https://github.com/MisakaTAT/Clover/releases"><img src="https://img.shields.io/github/v/release/MisakaTAT/Clover?include_prereleases&style=flat-square&label=Release" alt="Release" /></a>
    <a href="../LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License" /></a>
    <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/Rust-2024-000000?style=flat-square" alt="Rust 2024" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square" alt="React 19" />
  </p>

  <p>
    <a href="../README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <a href="#核心能力">核心能力</a> ·
    <a href="#下载与安装">下载与安装</a> ·
    <a href="#连接方式与运行说明">连接说明</a> ·
    <a href="#本地开发">本地开发</a> ·
    <a href="#校验与构建">校验与构建</a> ·
    <a href="https://github.com/MisakaTAT/Clover/releases">Releases</a>
  </p>

  <!-- 截图占位：放入主界面截图后取消注释并替换路径 -->
  <!-- <img src="./screenshots/dashboard.png" alt="Clover 主界面预览" width="880" /> -->
</div>

---

Clover 基于 Tauri、Rust 与 React 构建，通过本地 Socket、SSH 或 TCP（可选 TLS）直连目标 Docker Engine，**无需在服务器上部署任何 Agent**。

- **无侵入直连**：开箱即用，不在受控主机植入守护进程；一个窗口按分组和标签同时管理开发、测试与生产多环境，会话彼此隔离。
- **本地加密托管**：SSH 密码与私钥口令、TLS 私钥、镜像仓库/Git 凭据及通知 Webhook 均经 AES-256-GCM 加密落盘，主密钥交由操作系统密钥链托管。
- **轻量跨平台体验**：支持 Windows、macOS 与 Linux，内置简体中文、English、日本語三语界面。

## 核心能力

### 容器与基础设施

- **容器与运行监控**：完整的生命周期管理（创建、按现有配置重建、批量操作与清理），支持实时资源监控、流式日志过滤及内置容器文件浏览器。
- **镜像与私有仓库**：分层拉取进度与随时取消，支持标签、推送、导入/导出、更新检测、层历史检视与缓存清理；集中管理多个私有 Registry 凭据。
- **数据卷、网络与拓扑**：支持卷内文件管理与 `.tar.gz` 备份恢复；提供网络拓扑图直观呈现容器关联，并基于共享事件流实时跟踪 Engine 状态。
- **Daemon 配置**：在本地或 SSH 环境下直接编辑目标主机的 Docker Daemon 配置并重启引擎服务。

### 编排、应用模板与 GitOPS

Clover 将多容器应用统一抽象为 **Stack**，覆盖三种常见部署方式：

- **Compose 编排与接管**：内置 `compose.yml` 与 `.env`（支持敏感变量标记）编辑器，流式输出部署日志；可自动发现并接管主机上已运行的外部 Compose 项目。
- **应用模板**：兼容 1Panel 应用仓库规范，内置 `1Panel-dev/appstore` 与 `okxlin/appstore` 源，支持自定义模板仓库、代理与本地缓存，通过表单填写参数即可一键部署。
- **GitOPS 持续同步**：支持公开仓库、HTTPS Token 与 SSH 密钥认证，将 Stack 绑定到指定仓库与分支，按周期自动拉取新提交并重新部署（也可手动触发）。

### 终端与 SSH 端口转发

- **交互式终端**：基于 xterm.js，同时支持宿主机终端（本地 Shell / 远程 SSH）与容器 `exec` 终端，可自定义系统字体与外观样式。
- **容器级端口转发**：通过 SSH 隧道直接将远程容器内部端口（即使未暴露至宿主机）映射到本机，支持启动自动恢复与实时上下行速率采样。

### 镜像安全、调度与告警

- **漏洞扫描与 Safe-Pull**：自动调用目标主机的 `Trivy` / `Grype` CLI，未安装时回退至 `aquasec/trivy` 容器执行；纯 TCP 或离线场景支持导入 JSON 报告（最大 16 MB）。可按环境配置 `Critical` / `High` 等拦截基线与数量阈值，不达标的镜像更新将被阻止，不影响在线容器。
- **定时任务与告警审计**：支持资源清理、镜像更新检查、GitOPS 同步及日志清理的周期调度或手动执行；内置 `Webhook`、`Slack`、`Discord`、`飞书`、`钉钉`、`企业微信` 与 `Apprise` 通知渠道，订阅容器异常退出、健康检查异常、镜像可更新、同步/任务失败与 Safe-Pull 拦截事件，并保留完整操作审计记录。

## 下载与安装

前往 [GitHub Releases](https://github.com/MisakaTAT/Clover/releases) 下载对应平台的安装包，客户端内置自动更新检查。

| 平台        | 架构                                      | 安装包格式                    |
| ----------- | ----------------------------------------- | ----------------------------- |
| **macOS**   | Apple Silicon (`aarch64`) / Intel (`x64`) | `.dmg`                        |
| **Windows** | `x64` / `ARM64`                           | `setup.exe`（NSIS）           |
| **Linux**   | `x64` / `ARM64`                           | `.AppImage` / `.deb` / `.rpm` |

> [!TIP]
> **macOS 首次打开提示**：当前构建采用自签名（未经过 Apple 公证），若系统提示“已损坏”或“无法验证开发者”，拖入“应用程序”后执行以下命令再启动：
>
> ```bash
> xattr -cr /Applications/Clover.app
> ```

## 连接方式与运行说明

Clover 会根据连接协议自动启用或隐藏依赖宿主机权限的功能模块：

| 连接方式        | 认证与接入                                                                          |  宿主机终端 / Daemon / 端口转发  | 漏洞扫描方式                   |
| --------------- | ----------------------------------------------------------------------------------- | :------------------------------: | ------------------------------ |
| **本地 Socket** | 自动探测常见路径或自定义路径                                                        | 终端与 Daemon 支持（无端口转发） | 本机 CLI / 容器回退 / 报告导入 |
| **SSH**         | 密码、私钥（含口令）、SSH Agent、`ProxyJump`、`~/.ssh/config`、自定义 `DOCKER_HOST` |             全部支持             | 远程 CLI / 容器回退 / 报告导入 |
| **TCP / TLS**   | 明文 TCP、自定义 CA 或双向 TLS（mTLS）                                              |              不支持              | 导入 JSON 扫描报告             |

- 保存连接配置前支持直接测试草稿连通性；SSH 连接内置 Known Hosts 指纹校验，首次连接或指纹变更时弹窗确认，支持集中查看与清理。

> [!NOTE]
> 定时任务调度、GitOPS 自动轮询、告警事件监听及 SSH 端口转发均运行在本地桌面进程中，仅在 Clover 处于运行状态时生效。

## 本地开发

### 环境要求

- **Node.js**：24（CI 使用 `24.16.0`）
- **pnpm**：`11.3.0`
- **Rust**：`stable` 工具链（需包含 `rustfmt` 与 `clippy`）

各平台系统构建依赖：

- **macOS**：安装 Xcode Command Line Tools
  ```bash
  xcode-select --install
  ```
- **Linux（Ubuntu / Debian）**：
  ```bash
  sudo apt-get update
  sudo apt-get install -y \
    libwebkit2gtk-4.1-dev \
    libgtk-3-dev \
    libayatana-appindicator3-dev \
    librsvg2-dev \
    patchelf
  ```
  在 Linux ARM64 环境下执行打包时，另需安装 `libssl-dev`、`libfuse2` 与 `xdg-utils`。
- **Windows**：安装 Microsoft Visual Studio C++ Build Tools 与 WebView2 Runtime。

### 启动开发模式

在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

所有 Tauri 命令与事件统一注册在 `src-tauri/src/bindings.rs`。Debug 构建启动时会自动重新生成 `src/types/app-bindings.ts`；若只需更新绑定文件而不启动窗口，可执行：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings
```

## 校验与构建

提交代码前可运行与 CI 一致的完整校验：

```bash
# Rust 格式、静态检查、测试及 Specta 类型绑定一致性
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
git diff --exit-code -- src/types/app-bindings.ts

# 前端架构边界、类型检查、Lint、国际化键完整性与单元测试
pnpm check:architecture
pnpm typecheck
pnpm lint
pnpm check:i18n
pnpm test
```

本地构建与版本同步：

```bash
# 仅编译桌面端二进制（不生成安装包）
pnpm tauri build --no-bundle

# 生成当前平台的完整安装包
pnpm tauri build

# 同步更新 package.json、src-tauri/Cargo.toml 与 src-tauri/tauri.conf.json 版本号
pnpm release-version <version>
```

## 许可证

本项目基于 [GNU General Public License v3.0](../LICENSE) 协议开源。
