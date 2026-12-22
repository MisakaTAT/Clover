<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" alt="Clover Logo" width="104" height="104" />
  <h1>Clover</h1>
  <p>面向本地与远程主机的跨平台 Docker 桌面管理客户端</p>

  <p>
    <a href="https://github.com/MisakaTAT/ShipyardX/releases"><img src="https://img.shields.io/github/v/release/MisakaTAT/ShipyardX?include_prereleases&style=flat-square&label=Release" alt="Release" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-blue?style=flat-square" alt="License" /></a>
    <img src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square" alt="Tauri 2" />
    <img src="https://img.shields.io/badge/Rust-2024-000000?style=flat-square" alt="Rust" />
    <img src="https://img.shields.io/badge/React-19-149ECA?style=flat-square" alt="React 19" />
  </p>

  <p>
    <a href="#连接方式与能力差异">连接方式</a> ·
    <a href="#核心功能">核心功能</a> ·
    <a href="#安全中心与自动化">安全与自动化</a> ·
    <a href="#本地开发">本地开发</a> ·
    <a href="#校验与构建">校验与构建</a> ·
    <a href="https://github.com/MisakaTAT/ShipyardX/releases">下载发行版</a>
  </p>
</div>

---

Clover 基于 Tauri、Rust 与 React 构建，通过本地 Socket、SSH 或 TCP（可选 TLS）直接与目标 Docker Engine 通信，无需在受控主机上部署任何服务端 Agent。

| 特点 | 说明 |
| --- | --- |
| **直连无侵入** | 客户端主进程直接接管 Docker API、SSH 会话、SFTP 传输与后台调度，不向目标服务器植入额外守护进程。 |
| **多环境隔离** | 在同一窗口内按分组与标签维护多个开发、测试或生产环境，环境连接会话相互独立，变更单环境配置不影响其他节点。 |
| **本地安全托管** | 敏感凭据（SSH 密码与私钥口令、TLS 私钥、镜像仓库与 Git 凭据、通知 Webhook）均经 AES-256-GCM 加密落盘，主密钥由操作系统密钥链托管。 |

## 连接方式与能力差异

不同接入协议在底层主机权限上存在差异，Clover 会依据连接类型自动启用或隐藏对应模块：

| 连接方式 | 认证与连接配置 | 容器与基础资源 | 宿主机终端与 Daemon 配置 | SSH 端口转发 | 漏洞扫描执行方式 |
| --- | --- | :---: | :---: | :---: | --- |
| **本地 Socket** | 自动探测常见本地 Socket 路径，或自定义路径 | 支持 | 支持 | — | 本机 CLI / 容器回退 / 报告导入 |
| **SSH** | 密码、私钥文件（支持口令）、SSH Agent、`ProxyJump` 跳板机、读取 `~/.ssh/config`、自定义 `DOCKER_HOST` | 支持 | 支持 | 支持 | 远程 CLI / 容器回退 / 报告导入 |
| **TCP / TLS** | 明文 TCP、自定义 CA 证书或双向 TLS（mTLS）客户端证书 | 支持 | 不支持 | 不支持 | 导入 JSON 扫描报告 |

- **SSH 主机密钥校验**：内置 Known Hosts 指纹验证机制，首次连接未知主机或指纹发生变化时弹窗确认，支持集中查看、探测与清理受信任主机记录。
- **连接连通性测试**：支持在保存配置前直接测试草稿连接，验证链路与 Docker Engine 可达性。

## 核心功能

### 容器与基础设施

#### 容器与运行监控

- **生命周期管理**：查看列表与详情、创建新容器、按现有配置重建（端口、挂载、网络、环境变量与资源限制）、批量启停/重启/删除，以及清理已停止容器。
- **监控与日志**：展示实时资源占用与历史采样曲线（CPU、内存、网络 I/O、块设备 I/O）；支持结构化日志查询与实时流式日志过滤。
- **容器文件管理**：内置容器文件系统浏览器，支持目录浏览、文本在线读写、文件上传与下载、新建目录及删除。

#### 镜像与私有仓库

- **拉取与分发**：镜像拉取过程展示分层进度并支持随时取消；支持打标签、推送、导入/导出及镜像更新检测。
- **检视与清理**：查看镜像 Inspect 信息与构建层历史；支持清理悬空镜像、未使用镜像与 Build Cache。
- **私有仓库**：集中配置多个私有 Registry 凭据，并支持连通性测试。

#### 数据卷、网络与拓扑

- **数据卷与备份**：支持数据卷创建、检视与未使用卷清理；内置卷内文件管理，提供基于 `.tar.gz` 归档的备份与恢复。
- **网络管理**：支持自定义网络创建、详情与配置检视，以及容器与网络之间的连接和断开。
- **拓扑与实时事件**：以拓扑图直观展示容器与网络的关联关系；基于共享事件流实时跟踪 Docker Engine 事件与资源总览。

#### Docker Daemon

- 在本地或 SSH 环境下直接读取、编辑目标主机的 Docker Daemon 配置，并支持重启引擎服务。

### Compose 编排、应用商店与 GitOPS

Clover 将多容器应用统一抽象为 **Stack** 进行管理，支持三种部署来源：

1. **Compose Stack 手动编排与外部接管**
   - 内置编辑器编写 `compose.yml` 与 `.env` 环境变量（支持标记敏感变量），一键执行 `up`、`down`、`restart` 及拉取镜像后重新部署，并实时流式输出部署日志。
   - 自动扫描目标主机上已运行的外部 Compose 项目，支持将其接管至 Clover 统一维护。
2. **应用商店**
   - 兼容 1Panel 应用仓库目录规范，默认内置 `1Panel-dev/appstore` 与 `okxlin/appstore` 源，支持添加自定义 Git 应用源、配置网络代理及管理本地仓库缓存。
   - 浏览应用说明、切换版本并通过参数表单生成配置，直接部署为受管 Stack。
3. **GitOPS 持续同步**
   - 统一维护 Git 仓库连接（支持公开仓库、HTTPS Token 与 SSH 密钥认证）及分支可达性测试。
   - 将 Stack 绑定至指定仓库、分支、Compose 文件与 `.env` 路径，支持手动触发同步或按固定周期自动检测新提交并重新部署。

### 终端与 SSH 端口转发

- **交互式终端**：基于 xterm.js，同时支持打开宿主机终端（本地 Shell 或远程 SSH）与容器 `exec` 交互终端；可枚举本机系统字体并自定义终端样式。
- **容器级 SSH 端口转发**：通过 SSH 隧道将远程环境中的容器端口映射到本机指定网卡地址与端口，支持直接转发未暴露至宿主机的容器内部端口。规则支持随应用启动自动恢复、运行状态跟踪以及实时上下行速率采样。

## 安全中心与自动化

### 镜像漏洞扫描与 Safe-Pull

- **多引擎漏洞扫描**：自动探测目标主机上的 `Trivy` 与 `Grype` CLI；若主机未安装本地扫描器但存在 Docker CLI，可自动回退至 `aquasec/trivy` 容器执行扫描。在纯 TCP 环境或离线场景下，支持直接导入 Trivy / Grype JSON 扫描报告（最大 16 MB），按 CVE、受影响组件、已安装版本与修复版本展示详情。
- **Safe-Pull 更新策略**：支持按环境独立配置拦截阈值，包括阻断严重级别（`Critical` / `High`）、漏洞数量上限以及是否忽略无修复版本的漏洞。策略开启后，不满足安全基线的镜像更新会被拦截，原有运行容器不受影响。

### 定时任务、告警通知与审计

| 能力 | 支持范围 |
| --- | --- |
| **定时任务** | `Docker 资源清理`（停止容器、未使用网络、悬空镜像、构建缓存）、`镜像更新检查`、`GitOPS 同步`、`历史监控指标清理`、`操作日志清理`；支持按自定义周期自动调度，也可随时手动立即执行。 |
| **通知渠道** | `Webhook`、`Slack`、`Discord`、`飞书`、`钉钉`、`企业微信`、`Apprise`，支持单通道连通性测试。 |
| **订阅告警事件** | `容器异常退出`、`容器健康状态异常`、`镜像有可用更新`、`Git 同步失败`、`定时任务失败`、`Safe-Pull 拦截`。 |
| **操作审计** | 集中记录环境变更、资源操作、安全扫描、通知测试与定时任务执行结果，支持查阅与清理。 |

> [!NOTE]
> 定时任务调度、GitOPS 自动轮询、告警事件监听及 SSH 端口转发均运行在本地桌面进程中，仅在客户端处于运行状态时生效。

## 本地开发

### 环境要求

- **Node.js**：24（CI 使用 `24.16.0`）
- **pnpm**：`11.3.0`
- **Rust**：stable 工具链（需包含 `rustfmt` 与 `clippy` 组件）

<details>
<summary>各平台 Tauri 系统构建依赖（点击展开）</summary>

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

在仓库根目录执行：

```bash
pnpm install --frozen-lockfile
pnpm tauri dev
```

所有 Tauri 命令与事件统一注册在 `src-tauri/src/bindings.rs`。Debug 构建启动时会自动重新生成 `src/types/app-bindings.ts`；若只需更新绑定文件而不打开窗口，可执行：

```bash
cargo test --manifest-path src-tauri/Cargo.toml --lib export_bindings
```

## 校验与构建

提交代码前可运行与 CI 相同的完整校验步骤：

```bash
# Rust 格式、静态检查、测试及 Specta 类型绑定一致性检查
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

本地构建与版本管理命令：

```bash
# 仅编译桌面端二进制（不生成安装包）
pnpm tauri build --no-bundle

# 生成当前平台的完整安装包
pnpm tauri build

# 同步更新 package.json、src-tauri/Cargo.toml 与 src-tauri/tauri.conf.json 版本号
pnpm release-version <version>
```

## 许可证

本项目基于 [GNU General Public License v3.0](./LICENSE) 协议开源。
