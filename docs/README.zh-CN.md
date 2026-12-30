<div align="center">
  <img src="../src-tauri/icons/128x128@2x.png" alt="Clover Logo" width="88" height="88" />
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
    <a href="#下载与安装">下载安装</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#界面截图">界面截图</a> ·
    <a href="#核心能力">核心能力</a> ·
    <a href="#常见问题">常见问题</a> ·
    <a href="#本地开发">本地开发</a>
  </p>
</div>

## 为什么选择 Clover？

管理多台服务器上的 Docker，往往面临两难：部署 Web 面板需要安装服务端 Agent 并暴露额外端口，而纯靠 SSH 敲命令查监控、看日志、配隧道又过于低效。

Clover 是一款开源跨平台的 Docker 桌面客户端（支持 macOS、Windows、Linux），专为维护多台 VPS、Home Lab 或跨多环境运维的开发者、运维人员与小团队打造——无需在服务器上安装任何额外组件。

- **无需服务端 Agent。** 通过本地 Socket、TCP/TLS 或 SSH 直连主机，兼容 `~/.ssh/config` 与 `ProxyJump`。用分组和标签整理不同环境的主机。
- **完整的 Docker 资源管理。** 统一查看和管理各台主机上的容器、镜像、网络、存储卷、容器内文件及 Docker Engine 配置。
- **保留现有的 Compose 项目。** 直接识别并接管主机上已在运行的项目，不移动工作目录，也不改写原有配置文件。
- **可控的 GitOPS 同步。** 可以看到每台主机在跑哪些服务、每个关联 Git 的项目上次同步到了哪个 Commit，以及下次同步会改动什么。测试环境自动跟分支，生产环境看清差异后再手动同步，回滚时可以暂停自动同步。
- **支持 1Panel 应用模板。** 常见的自托管服务直接用 1Panel 模板部署，不用每次都从头写 Compose 文件。
- **内置监控、日志和终端。** 直接看主机与容器指标、资源拓扑、实时日志，也能打开交互式终端，不用来回切一堆 SSH 标签页。
- **不开端口也能访问内网容器。** 通过 SSH 转发容器端口，宿主机不用对外暴露端口，本地数据库客户端就能直接连上远程 PostgreSQL。
- **Safe-Pull 漏洞更新拦截。** 替换容器前先用 Trivy 或 Grype 扫描候选镜像，避免存在漏洞的版本直接更新上去。
- **备份、定时任务和告警。** 支持存储卷备份恢复、定时任务，并把告警发送到你常用的通知渠道。

## 下载与安装

选择与操作系统和处理器匹配的安装包。Clover 支持简体中文、英语和日语，可在应用内检查更新。[下载 Clover](https://github.com/MisakaTAT/Clover/releases)

| 平台        | 架构                                      | 安装包格式                    |
| ----------- | ----------------------------------------- | ----------------------------- |
| **macOS**   | Apple Silicon (`aarch64`) / Intel (`x64`) | `.dmg`                        |
| **Windows** | `x64` / `ARM64`                           | `setup.exe`（NSIS）           |
| **Linux**   | `x64` / `ARM64`                           | `.AppImage` / `.deb` / `.rpm` |

<details>
<summary>macOS 首次启动时提示“已损坏”或“无法验证开发者”</summary>

当前 macOS 版本使用自签名。确认安装包来自项目发布页后，将 Clover 拖入“应用程序”文件夹，在终端执行以下命令，再打开 Clover。

```bash
sudo xattr -d com.apple.quarantine /Applications/Clover.app
```

</details>

## 快速开始

1. **添加主机**　打开「环境管理」→「添加环境」。本机选择检测到的 Docker Socket 或指定路径，远程服务器填写 SSH 登录信息，已有 Docker API 端点也可使用 TCP/TLS。
2. **验证连接**　点击「测试连接」。首次使用 SSH 或主机指纹变化时，核对指纹后确认。保存并打开环境，在仪表盘查看容器状态和 Docker 磁盘占用。
3. **管理第一个应用**　使用本地 Socket 或 SSH 连接时，打开「应用栈」接管已有 Compose 项目，或选择「新建应用栈」导入配置。部署前可校验配置，部署时可跟踪日志。

## 界面截图

<table>
  <tr>
    <td align="center" width="33%">
      <a href="./screenshots/dashboard-zh-CN.png"><img src="./screenshots/dashboard-zh-CN.png" alt="主机监控与 Docker 磁盘占用" width="100%" /></a><br>
      <strong>仪表盘</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/environments-zh-CN.png"><img src="./screenshots/environments-zh-CN.png" alt="按用途分组的 Docker 主机和容器运行状态" width="100%" /></a><br>
      <strong>环境管理</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/topology-zh-CN.png"><img src="./screenshots/topology-zh-CN.png" alt="portal 应用栈的网络与存储卷拓扑" width="100%" /></a><br>
      <strong>网络拓扑</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./screenshots/gitops-zh-CN.png"><img src="./screenshots/gitops-zh-CN.png" alt="预发布环境的 Git 仓库、分支与应用栈同步状态" width="100%" /></a><br>
      <strong>GitOPS 同步</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/port-forward-zh-CN.png"><img src="./screenshots/port-forward-zh-CN.png" alt="跨主机的 SSH 隧道、端口映射与实时流量" width="100%" /></a><br>
      <strong>SSH 端口转发</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/automation-zh-CN.png"><img src="./screenshots/automation-zh-CN.png" alt="多环境定时任务、执行结果与下次运行时间" width="100%" /></a><br>
      <strong>定时任务</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./screenshots/containers-zh-CN.png"><img src="./screenshots/containers-zh-CN.png" alt="容器资源用量" width="100%" /></a><br>
      <strong>容器管理</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/stats-zh-CN.png"><img src="./screenshots/stats-zh-CN.png" alt="portal-api-1 的 CPU、内存、网络和磁盘用量" width="100%" /></a><br>
      <strong>容器资源监控</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/logs-zh-CN.png"><img src="./screenshots/logs-zh-CN.png" alt="portal-api-1 的实时请求日志" width="100%" /></a><br>
      <strong>容器日志</strong>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <a href="./screenshots/images-zh-CN.png"><img src="./screenshots/images-zh-CN.png" alt="镜像版本、更新状态与使用情况" width="100%" /></a><br>
      <strong>镜像管理</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/volumes-zh-CN.png"><img src="./screenshots/volumes-zh-CN.png" alt="存储卷的挂载路径与关联容器" width="100%" /></a><br>
      <strong>存储卷</strong>
    </td>
    <td align="center" width="33%">
      <a href="./screenshots/compose-zh-CN.png"><img src="./screenshots/compose-zh-CN.png" alt="Compose 编排与环境变量" width="100%" /></a><br>
      <strong>Compose 编排</strong>
    </td>
  </tr>
</table>

## 核心能力

### 各连接方式支持的功能

| 功能 | 本地 Socket | SSH | TCP / TLS |
| --- | --- | --- | --- |
| 容器、镜像、网络与存储卷 | 支持 | 支持 | 支持 |
| 容器终端与日志 | 支持 | 支持 | 支持 |
| 主机监控与终端 | 支持 | 支持 | — |
| Compose 部署 | 本机 CLI | 远程 CLI | — |
| 引擎配置与重启 | 仅 Linux | 支持 | — |
| 端口转发 | — | 支持 | — |
| 镜像扫描 | 扫描或导入 | 扫描或导入 | 导入报告 |

### 多主机与远程访问

- **环境管理** — 按名称、地址、分组或标签查找主机，集中查看在线状态和容器运行数量。每台主机的终端会话相互独立。
- **SSH 连接** — 支持密码、私钥、SSH Agent、`ProxyJump`、`~/.ssh/config` 和自定义 `DOCKER_HOST`，可集中管理已保存的主机指纹。
- **端口转发** — 跨环境转发容器端口或内网服务，支持指定本地监听地址。按规则查看活跃连接数、实时速率与累计流量，并可在 Clover 启动时自动恢复指定隧道。
- **引擎配置与磁盘清理** — 在本地 Linux 主机或 SSH 环境中编辑 Docker 守护进程配置并重启引擎。按类别查看 Docker 磁盘占用，并在清理前预览可回收的容器、镜像、存储卷和构建缓存。

### 应用栈与 GitOPS

- **Compose 编辑器** — 支持原地接管主机上已有的 Compose 项目或新建应用栈，并排编辑 `compose.yaml` 和 `.env`，标记敏感变量并在部署前校验配置。支持构建镜像、重新部署整个应用栈、查看应用栈或单服务实时日志，以及更新、重启和扩缩指定服务。
- **GitOPS 同步** — 为每个应用栈指定仓库、分支和配置文件路径，查看当前提交、同步状态与最近同步时间；支持同步前预览差异、浏览提交历史并回滚（回滚时可选择暂停自动同步）。支持公开仓库、HTTPS 令牌和 SSH 密钥。
- **应用模板** — 通过表单填写部署参数。内置 `1Panel-dev/appstore` 和 `okxlin/appstore`，支持自定义 1Panel 兼容仓库、代理和本地缓存。

### 容器、网络与存储

- **容器管理** — 创建容器、查看原始 Inspect 配置，支持复用现有配置重建或基于最新/本地镜像更新容器，以及暂停/恢复、批量启停和清理操作。
- **网络与存储卷** — 创建、查看、删除和清理网络与存储卷，支持将容器接入或移出网络并指定静态 IPv4/IPv6 地址与别名。
- **监控与排障** — 查看主机负载及单个容器的 CPU、内存、网络和磁盘 I/O 趋势。结合 Docker 事件、实时日志、进程列表和容器终端排查异常。
- **资源拓扑** — 按应用栈查看容器连接的网络及挂载的存储卷，识别多个服务共用的资源。
- **文件与备份** — 在容器和存储卷中浏览文件、在线编辑文本、新建目录以及上传下载，支持通过 `.tar.gz` 归档备份和恢复卷数据。

### 镜像与安全策略

- **镜像管理** — 管理多个私有仓库的凭据，检查镜像更新、查看镜像层历史及关联容器。支持分层拉取与取消下载、通过内联 Dockerfile 或构建上下文归档构建镜像、标签管理、推送、导入导出和缓存清理。
- **漏洞扫描** — 调用主机上的 Trivy 或 Grype，也可通过 Trivy 容器执行扫描。支持导入最大 16 MiB 的 JSON 报告。
- **Safe-Pull** — 按环境设置漏洞严重级别和数量阈值。启用后，Clover 在替换容器前核对候选镜像的扫描结果。若策略拦截更新，原容器继续运行。

### 自动化与告警

- **定时任务** — 按环境安排镜像更新检查、GitOPS 同步和资源清理，设置操作记录保留期限。支持手动执行并查看任务输出和下次运行时间。
- **事件通知** — 订阅异常退出、健康检查失败、镜像可更新、同步或任务失败、Safe-Pull 拦截等事件。支持系统桌面通知、Webhook、Slack、Discord、飞书、钉钉、企业微信和 Apprise，并可测试渠道连通性。
- **操作审计** — 按环境和资源查找操作记录，追溯执行时间、操作内容和结果。

### 桌面体验、网络代理与配置备份

- **命令面板与快捷键** — 通过全局命令面板快速切换环境、跳转页面和执行操作，支持自定义命令面板、页内搜索、终端搜索与文件保存快捷键。
- **终端与系统托盘** — 支持自定义 xterm.js 配色主题、系统字体、连字、回滚缓冲、终端内搜索与 WebGL 渲染；开启关闭到托盘后可在后台持续运行端口转发、定时任务和事件告警。
- **网络代理** — 支持系统代理、直连或自定义 HTTP / HTTPS / SOCKS5 代理（含认证与 `no_proxy` 规则），可全局生效或按模块单独配置（镜像仓库、应用模板、应用更新、GitOPS、事件通知），并支持连通性测试。
- **加密配置备份** — 使用口令加密导出和导入 `.clover-backup` 备份文件，覆盖环境、镜像仓库、Git 仓库、通知渠道、定时任务、网络代理、模板源、已知主机和偏好设置，支持按类别勾选、导入前预览与冲突处理（跳过/覆盖）。

## 常见问题

<details>
<summary><strong>远程主机应该选 SSH 还是 TCP/TLS？</strong></summary>

需要部署 Compose、查看主机指标、打开主机终端或转发端口时，选择 SSH。已有 Docker API 端点且主要管理容器、镜像、网络和存储卷时，可以直接连接 TCP。TLS 支持自定义 CA 和双向认证。

</details>

<details>
<summary><strong>能连接 Docker，但应用栈部署提示找不到 Compose，应该检查哪里？</strong></summary>

在执行部署的主机上运行 `docker compose version` 或 `docker-compose version`。本地 Socket 使用本机的 Compose，SSH 使用远程主机的 Compose。通过 SSH 连接时，请用 Clover 中配置的账号检查命令是否可用。

</details>

<details>
<summary><strong>退出 Clover 后，哪些功能会停止？</strong></summary>

Docker Engine 继续管理已部署的容器。定时任务、GitOPS 轮询、告警监听和 SSH 端口转发由桌面客户端执行，使用期间需保持 Clover 运行。

</details>

<details>
<summary><strong>连接凭据如何保存？</strong></summary>

Clover 使用 AES-256-GCM 在本地加密保存 SSH 密码和私钥口令、TLS 私钥、镜像仓库及 Git 凭据、代理密码和通知 Webhook。主密钥由操作系统密钥链保管。

</details>

## 本地开发

Clover 使用 Tauri 2、Rust 和 React 19 构建。

### 环境要求

- **Node.js**：24（CI 使用 `24.16.0`）
- **pnpm**：`11.3.0`
- **Rust**：`stable` 工具链（需包含 `rustfmt` 与 `clippy`）

<details>
<summary>各平台构建依赖</summary>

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

</details>

### 启动开发模式

在仓库根目录安装依赖并启动 Clover。

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

所有 Tauri 命令与事件统一注册在 `src-tauri/src/bindings.rs`。Debug 构建启动时会自动重新生成 `src/types/app-bindings.ts`。也可以单独运行绑定生成命令。

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings
```

## 校验与构建

在仓库根目录运行以下命令，与 CI 的校验步骤保持一致。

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

### 构建与版本同步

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
