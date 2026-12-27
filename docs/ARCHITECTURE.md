# 架构与目录说明

## 1. 设计取舍

PhaseTEE 选择 **驻留在原生 `/system/bin/keystore2` 进程内做 Binder 事务拦截**，而不是像部分同类项目那样启动独立的替代 `keystore2` 守护进程。

这样做带来三个直接收益：
1. **原生错误与权限语义 100% 保留**：密钥权限检查（`KeyPerm`）、`grant` 表、超级密钥（Super Key）解锁、SQLite 事务与报错源码位置（`file:line`）全部由系统原生 `keystore2` 产生。
2. **无额外 IPC 跳转**：不需要在标准 `keystore2` 与自建服务之间转发文件描述符与 Parcel，减少了 Binder 死锁与看门狗超时风险。
3. **双安全级别独立建模**：进程内维护独立的 TEE TA 与 StrongBox TA 实例，共享设备冻结的 KEK 输入参数，保证不同配置和级别间的密钥 Blob 一致可解。

## 2. 源码组件矩阵

| 目录 / 模块 | 语言 | 主要职责 |
| :--- | :--- | :--- |
| `rust/teesim-km/` | Rust（C ABI） | 封装 AOSP `kmr-ta` 参考 TA、Keybox 批次证书签发（`attest.rs`）、叶证书重签（`resign.rs`）、密钥 Blob 标记与参数编码（`ops.rs` / `capi`） |
| `keymint/` | C++20 | Android 12+ `libteesim_keymint.so`：注入入口、PLT `AIBinder_transact` 拦截、`IKeystoreService` 入口门控、TEE/StrongBox 设备代理与路由（`keymint_router.cpp`） |
| `keystore/` | C++20 | Android 10–11 旧版 `keystore` 守护进程适配层（`libteesim_keystore.so`） |
| `common/` | C++20 | 控制通道协议与 JSON 解析（`control.cpp`）、日志上下文（`log_context.cpp`）、脱敏（`redact.cpp`） |
| `injector/` | C++20 | ptrace 远程注入器 `inject`：优先通过 Unix Socket `SCM_RIGHTS` 传递 memfd FD 配合 `android_dlopen_ext` 加载，失败回退暂存拷贝；附带 WebUI 连接工具 `teesim-uds` |
| `app/src/main/java/org/matrix/teesim/` | Kotlin | 以 `app_process` 运行的控制守护（`App`、`Control`），负责采集 Harvest、解析作用域（`Scope` / `Resolver`）、推送配置、重签存量证书（`ReAttest`）、RKP 属性维护、包变更监视（`PackageWatch`，自动纳入新装应用）、密钥管理与离线 WebUI 桥接 API（`KeyAdmin`） |
| `logcat/` | C | 原生 `liblog` 日志读取器（`libteesim_logcat.so`），按 PID 和标签过滤日志供 WebUI 实时显示 |
| `module/` | Shell + Web 原生 ES Module | PhaseRoot 清单（`module.prop`）、守护与生命周期脚本（`supervise.sh`、`stage.sh`、`daemon`）、默认配置与纯离线 WebUI（`webroot/`） |

## 3. 运行时关键路径与端口

模块在 PhaseRoot 上运行使用 `trusted_avc=true` 执行域，无需在模块根目录放置 `sepolicy.rule`。数据目录 `/data/adb/teesim` 权限为 `0700`。

| 路径 | 权限 / 属主 | 用途 |
| :--- | :--- | :--- |
| `/data/adb/teesim/config.json` | `0600` | 用户配置与多方案定义 |
| `/data/adb/teesim/*.xml` | `0600` | Keybox 证书与私钥文件（支持 TEE 主 Keybox 与独立 StrongBox Keybox） |
| `/data/adb/teesim/ta_secrets.json` | `0600` | 持久化保存的每设备 32 字节 `uniqueIdHbk` 十六进制种子 |
| `/data/adb/teesim/harvested.json` | `0600` | 首次采集并冻结的设备启动参数（Boot Key、Hash、Patch Level 等） |
| `/data/adb/teesim/overrides.json` / `props.json` / `rkp.json` | `0600` | WebUI 覆盖项、系统属性原值备份与 RKP 删除意图持久化 |
| `/data/adb/teesim/admin.token` | `0600` | WebUI 调用本地 `KeyAdmin` 接口的鉴权 Token |
| `/data/adb/teesim/admin.sock` | Unix Socket（目录 `0700` 保护） | `KeyAdmin` 本地套接字（由 `teesim-uds` 客户端访问，不监听 TCP 端口） |
| `/data/adb/teesim/injected.json` | `0600` | 记录当前 `keystore2` PID、启动时间与拦截器 inode，用于守护重启后避免重复注入 |
| `/data/misc/keystore/.ks_ctl_sock` | Unix Socket（keystore 属主绑定） | 控制守护向进程内拦截器推送配置和发起重签的内部控制通道 |

## 4. WebUI 架构

- **零依赖纯静态**：`module/webroot/` 不使用任何外部 CDN、框架打包器或字体库，遵循严格 Content-Security-Policy。
- **分层结构**：
  - `js/domain/`：纯函数配置模式（`schema.js`）与校验器（`validate.js`），无 DOM 依赖，可直接在 Node.js `node:test` 下运行单元测试。
  - `js/data/`：配置读写、Keybox 导入检查、RKP 属性与 `KeyAdmin` 通信封装。
  - `js/views/`：主页（`home-view.js`）、选择应用（`apps-view.js`）、设置（`settings-view.js`）以及密钥和日志弹窗。
- **权限桥接**：通过 Root Manager 的 `ksu.exec` 执行本地只读/受鉴权命令调用 `admin.sock`，所有写操作均先校验 `saveConfig` 返回结果，失败自动回滚内存状态。
