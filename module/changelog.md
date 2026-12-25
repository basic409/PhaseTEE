### v1.1.0 更新内容

本次更新修复了若干安全与稳定性漏洞点，并改进 StrongBox、Keybox 与 Keystore2 兼容性：

- **漏洞点与协议规范修复**
  - 修复 StrongBox 与 TEE 共用单 Keybox 导致证书链签发者不一致的漏洞点：支持按方案配置独立 `keyboxStrongBox`，并新增全局 `strongBox.forceBroken` 开关在 `keystore2` 层对目标应用原生返回 `HARDWARE_TYPE_UNAVAILABLE` 以平滑回退 TEE。
  - 修复 Patch 模式重签 RSA 叶证书时 `sha256WithRSAEncryption` 缺少 RFC 4055 / RFC 5758 `NULL` 参数（`05 00`）的编码漏洞点。
  - 修复默认使用 AOSP 示例常量作为 `unique_id_hbk` 的漏洞点：改为每设备首次生成并持久化 32 字节随机密钥（`/data/adb/teesim/ta_secrets.json`，权限 `0600`）。
  - 修复注入器 FD 传递未校验对端凭据的漏洞点：启用 `SO_PASSCRED` 并验证 `SCM_CREDENTIALS`（UID/PID），远程 `android_dlopen_ext`/`dlsym` 后清空 `dlerror()` 残留状态。
  - 修复软件 TA 路径未模拟硬件响应时序的异常点：新增可开关的硬件响应时序仿真（Patch 模式真实硬件调用不额外叠加延迟）。
  - 修复 `keymint_hook.cpp` 遗漏 `deviceLocked`、`earlyBootEnded` 与 `setAdditionalAttestationInfo` 事务路由的漏洞点，以及 `import_key` 未按规范无条件拒绝 `EARLY_BOOT_ONLY` 的问题。

- **稳定性与兼容性改进**
  - 加固 Keybox XML 解析：兼容大小写 `rsa`/`ecdsa`/`ec`、EC PKCS#8 与 SEC1 私钥及 RSA PKCS#8 解包；跳过单个损坏条目而不阻断整份 Keybox，多条目按干净 RKP 链与 TEE/StrongBox 主题择优。
  - 补全隔离服务与 SDK Sandbox 子进程 UID 发现与运行期动态学习；`ReAttest` 按原叶证书安全级别匹配对应 TA 重签；`KeystoreDb.listKeys` 在数据库不可用时明确返回错误状态。
  - 清理守护进程名、控制套接字路径、探针别名与日志标签（`PhaseTEE`）中的旧上游命名残留。
  - WebUI 设置页新增「StrongBox 与兼容策略」卡片，方案设置与高级配置支持 `keyboxStrongBox` 编辑与校验。

### 校验
- WebUI 单元测试与语法检查：`node --test module/webroot/tests/domain.test.mjs`、`checkWebrootJs`
- GitHub Actions CI：`./rust/build.sh clippy` 与 `./gradlew zipRelease zipDebug` 全量通过。
