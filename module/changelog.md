### v1.1.0 更新内容

- **隐蔽性深度增强**
  - **StrongBox 独立 Keybox 与原生屏蔽策略**：支持每方案配置独立的 `keyboxStrongBox`，消除 TEE 与 StrongBox 共用同一批次签发者（`sb_tee_signer`）的特征；新增全局 `strongBox.forceBroken` 开关，在 `keystore2` 的 `IKeystoreService::getSecurityLevel` 与 `sqlite3_column_blob`（`km_uuid`）层对目标应用原生返回 `HARDWARE_TYPE_UNAVAILABLE`，无独立 StrongBox Keybox 时让目标应用自然回退 TEE。
  - **安全世界耗时模型（`stealth.timingModel`）**：对软件 TA 的密钥生成与 `begin()` 操作补齐贴近真实 TEE/StrongBox 的延迟包络，消除亚毫秒正常世界执行侧信道（Patch 模式硬件调用不额外叠加延迟）。
  - **去特征化与每设备持久化密钥种子**：以每设备持久化的 32 字节随机 `unique_id_hbk`（`/data/adb/teesim/ta_secrets.json`，权限 `0600`）替换 AOSP 示例常量；中性化 TA `HardwareInfo`/`RpcInfoV3` 标识、守护进程名（`ks-ctrl`）、注入器随机库名（`libpt_*`）、控制套接字路径（`/data/misc/keystore/.ks_ctl_sock`）、内核线程名、Harvest 随机探针别名与日志标签（`PhaseTEE`）。
  - **注入握手加固**：注入器 FD 传递启用 `SO_PASSCRED` 并校验对端 `SCM_CREDENTIALS`（UID/PID），远程 `android_dlopen_ext`/`dlsym` 后主动清空 `dlerror()` 状态。
  - **X.509 签名算法编码合规**：Patch 模式重签叶证书对 `sha256WithRSAEncryption` 正确写入 `NULL`（`05 00`）参数（RFC 5758 / RFC 4055），ECDSA 省略参数。

- **稳定性与兼容性修复**
  - **Keybox 解析加固**：支持大小写无关的 `rsa`/`ecdsa`/`ec` 标签、EC PKCS#8 与 SEC1 私钥格式、RSA PKCS#1 结构校验与 PKCS#8 解包；单个损坏条目跳过告警而不阻断整个 Keybox，多条目按干净 RKP 链及 TEE/StrongBox 主题优先级评分选择。
  - **AIDL 事务拦截补全**：`keymint_hook.cpp` 补全 `deviceLocked`、`earlyBootEnded` 与 `setAdditionalAttestationInfo` 的事务路由；Rust TA `import_key` 严格遵循规范无条件拒绝 `EARLY_BOOT_ONLY`。
  - **隔离进程 / SDK Sandbox 覆盖**：`Scope.kt` 扫描目标应用的隔离服务与沙箱子进程 UID，`keymint_router.cpp` 动态学习运行期 `ATTESTATION_APPLICATION_ID` 匹配的隔离 UID。
  - **重签级别对齐与 DB 容错**：`ReAttest` 按原叶证书安全级别请求对应 TEE/StrongBox TA 重签；`KeystoreDb.listKeys` 在数据库不可用时明确返回错误状态而非静默空列表。
  - **WebUI 配置升级**：设置页新增「隐蔽性与 StrongBox 策略」卡片，方案设置与高级配置支持 `keyboxStrongBox` 编辑与校验。

### 校验
- WebUI 单元测试与语法检查：`node --test module/webroot/tests/domain.test.mjs`、`checkWebrootJs`
- GitHub Actions CI：`./rust/build.sh clippy` 与 `./gradlew zipRelease zipDebug` 全量通过。
