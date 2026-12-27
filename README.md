<div align="center">

# PhaseTEE

**面向 PhaseRoot 的进程内 KeyMint / Keystore2 证明代理模块**

基于嵌入式 Rust `kmr-ta` 参考 TA 与 Binder 事务拦截，支持 X.509 证书链重签、多 Keybox 策略隔离与纯离线 WebUI 管理。  
基于 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（TEES）下游维护。

![Release](https://img.shields.io/github/v/release/basic409/PhaseTEE?label=Release&color=059669)
![Build](https://img.shields.io/github/actions/workflow/status/basic409/PhaseTEE/build.yml?branch=main&label=CI)
![Android](https://img.shields.io/badge/Android-10%20%E2%80%93%2016-blue)
![Host](https://img.shields.io/badge/Runtime-PhaseRoot-purple)
![WebUI](https://img.shields.io/badge/WebUI-100%25%20Offline-0ea5e9)

[特性概览](#特性概览) · [工作原理](#工作原理) · [快速开始](#快速开始) · [文档导航](#文档导航) · [源码构建](#从源码构建)

</div>

---

## 特性概览

| 模块 | 能力 | 说明 |
| :--- | :--- | :--- |
| **KeyMint / Keystore2 代理** | 双模式支持 | 在 `keystore2` 进程内拦截 KeyMint 事务；支持 Android 10–16（KeyMint HAL 与 legacy Keystore） |
| **StrongBox 策略** | 双 Keybox / 原生回退 | 支持独立 `keyboxStrongBox`；无独立 Keybox 时可对目标应用开启原生 `HARDWARE_TYPE_UNAVAILABLE` 回退 TEE |
| **多方案与作用域** | 细粒度路由 | 按包名、多用户（`pkg@user`）或 `uid:N` 分配独立 Keybox；自动覆盖隔离服务与 SDK Sandbox 子进程；`autoIncludeNewApps` 由守护进程的包变更监视器实时发现新装应用 |
| **Keybox 与证书** | 高容错解析 | 支持 EC PKCS#8 / SEC1、RSA PKCS#1 / PKCS#8、大小写无关标签、坏条目容错与 RKP 状态解析 |
| **证书链修补** | 协议规范合规 | Patch 模式保留真实硬件密钥 Blob、重签叶证书并修补 Root of Trust，严格遵循 RFC 4055 / RFC 5758 编码；同 Keybox 多条链时自动择优（同安全级别优先，其次选择非 orange 的 RKP 链或原厂链） |
| **离线 WebUI** | 零外部请求 | 严格 CSP、默认简体中文（可切换英文）、浅色/深色主题；覆盖方案、应用、Keybox、密钥与日志管理 |
| **PhaseRoot 集成** | 原生模块生命周期 | 适配 `prctl` 生命周期与 `trusted_avc` 执行域；支持自检、热恢复与 `update.json` OTA 检查 |

## 工作原理

```mermaid
flowchart LR
    A["目标应用<br/>KeyStore / KeyMint API"] --> K["keystore2 守护进程"]
    K --> B{"进程内拦截器<br/>libteesim_keymint.so"}
    B -->|"非目标调用"| H["真实硬件 HAL<br/>原样透传"]
    B -->|"Patch 模式"| H
    H --> R1["重签叶证书 + 修补 Root of Trust"]
    B -->|"Generation 模式"| T["内置 Rust kmr-ta<br/>进程内生成并签名"]
    T --> R2["Keybox 证书链输出"]
    R1 --> K
    R2 --> K
```

| 签发模式 | 密钥 Blob 归属 | 证书链来源 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **`patch`（默认）** | 保留真实硬件密钥 Blob，后续运算转发真实 HAL | 真实 HAL 生成叶证书后由 Keybox 重签并修补 Root of Trust | 需要密钥真实留在硬件 TEE 中、仅替换证书链的应用 |
| **`generation`** | 由内置 Rust `kmr-ta` 软件生成并管理 | 由 Keybox 批次密钥直接签发完整证书链 | 硬件 TEE 不可用、导入密钥或需要完全受控链的场景 |

## 快速开始

> [!NOTE]
> 运行环境要求 **PhaseRoot** 宿主（`HOST_ABI_VERSION=2` 及以上）。如同时安装并启用了 TrickyStore，请先禁用并重启设备，避免占用同一 Keystore 路径。

1. **安装模块**  
   在 PhaseRoot Manager 中刷入 `PhaseTEE-<version>-Release.zip`，或推送模块目录后使用 `prctl` 管理。
2. **武装与自检**  
   模块默认 `autostart=true` 在 `service` 阶段自动启动；手动运维可使用随附脚本：
   ```bash
   sh stage.sh arm        # 立即武装并注入 keystore
   sh stage.sh status     # 查看守护与 keystore 拦截状态（支持 --json）
   sh stage.sh selftest   # 检查清单、二进制、数据目录与能力表
   sh stage.sh stop       # 撤防并恢复系统属性
   ```
3. **配置 Keybox 与目标应用**  
   默认数据目录为 `/data/adb/teesim/`：将 Keybox 放入 `keybox.xml`（若存在 TrickyStore 的 Keybox 会自动导入），编辑 `config.json` 或直接在管理器 **WebUI** 中选择应用与配置方案。完整字段说明见 [配置指南](docs/CONFIGURATION.md)。

## 文档导航

| 文档 | 内容 | 适用读者 |
| :--- | :--- | :--- |
| [配置指南 `docs/CONFIGURATION.md`](docs/CONFIGURATION.md) | `config.json` 全字段表格、StrongBox 策略对比、`patchLevel` 与 `apps` 语法 | 日常使用与调优 |
| [漏洞与稳定性修复 `docs/STABILITY.md`](docs/STABILITY.md) | 相对上游 TEES 的全部漏洞点修复、协议合规修正与兼容性改进表格 | 升级核对与问题排查 |
| [架构与目录说明 `docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 源码组件职责矩阵、运行时文件与套接字说明、WebUI 离线架构 | 二次开发与审计 |
| [更新日志 `module/changelog.md`](module/changelog.md) | 各版本发布说明（同时作为 GitHub Release 正文） | 关注版本变化的所有人 |

## 从源码构建

CI 环境固定使用 JDK 21、Android NDK `28.2.13676358`、CMake `3.22.1` 与 `cargo-ndk 4.1.2`。

| 任务 | 命令 | 输出 / 作用 |
| :--- | :--- | :--- |
| Release 模块包 | `./gradlew zipRelease` | `out/PhaseTEE-1.1.2-Release.zip`（R8 压缩 `classes.dex`） |
| Debug 模块包 | `./gradlew zipDebug` | `out/PhaseTEE-1.1.2-Debug.zip`（含完整 APK 与详细日志） |
| Rust TA 静态检查 | `./rust/build.sh clippy` | 校验 `teesim-km` crate 的 cast 限制与类型检查 |
| WebUI 语法检查 | `./gradlew checkWebrootJs` | 对所有 ES Module 执行 `node --input-type=module --check` |
| WebUI 单元测试 | `node --test module/webroot/tests/domain.test.mjs` | 校验 i18n 词条一致性、配置校验与保存回滚逻辑 |

## 致谢与许可

- 上游项目：[JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)
- 参考 AOSP KeyMint 参考 TA（`kmr-ta` / `kmr-wire`）与 BoringSSL
- 遵循仓库根目录 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
