# 漏洞与稳定性修复明细

本文以表格形式汇总 PhaseTEE 相对上游 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（TEES）修复的安全漏洞点、协议编码缺陷与运行稳定性问题。

## 1. StrongBox 与证书链一致性

| 类别 | 问题点 | 修复方案 | 涉及文件 |
| :--- | :--- | :--- | :--- |
| 漏洞点修复 | StrongBox 与 TEE 默认共用同一 Keybox，导致批次证书签发者主题（`O=TEE` vs `O=StrongBox`）与证书内安全级别字段矛盾 | 支持每方案 `keyboxStrongBox` 独立构建 StrongBox TA，启动失败时回退主 Keybox 并记录告警 | `keymint_router.cpp`、`attest.rs` |
| 漏洞点修复 | 仅伪造 KeyMint 层错误但应用仍能从 `IKeystoreService.getSecurityLevel` 或数据库旧 `km_uuid` 获取 StrongBox | 实现 `AIBinder_Class` 的 `onTransact` 槽位接管与 `sqlite3_column_blob`（`km_uuid`）过滤，让 `keystore2` 自身抛出原生 `HARDWARE_TYPE_UNAVAILABLE` 和源码行号 | `keymint_hook.cpp` |
| 稳定性改进 | 重签存量密钥（`ReAttest`）固定使用 TEE TA，可能把 StrongBox 级别记录签在 TEE Keybox 下 | 从 X.509 `KeyDescription` 索引 1 解析原叶证书 `securityLevel`，在 `resign` 请求中透传并选择对应级别 TA | `KeystoreDb.kt`、`ReAttest.kt`、`Control.kt`、`keymint_router.cpp` |

## 2. Keybox 解析与 X.509 协议编码

| 类别 | 问题点 | 修复方案 | 涉及文件 |
| :--- | :--- | :--- | :--- |
| 协议漏洞点 | Patch 模式重签 `sha256WithRSAEncryption` 签名算法缺少 `NULL` 参数（`05 00`），违反 RFC 4055 / RFC 5758 | 在 `patch_attestation` 中对非 EC 签名算法写入 `Some(Any::null())` 参数，EC 算法保持 `None` | `rust/teesim-km/src/resign.rs` |
| 兼容性缺陷 | EC 私钥为 PKCS#8 格式时无法导入（上游 issue #329） | EC 解析先尝试 `ec::import_pkcs8_key`，回退 `ec::import_sec1_private_key` | `rust/teesim-km/src/attest.rs` |
| 稳定性缺陷 | Keybox 内混入单个损坏条目或把 EC 私钥误填进 `algorithm="rsa"` 导致整份 Keybox 解析失败 | 改为逐条目解析并跳过坏条目（`log::warn!`），仅当 RSA 与 EC 全部不可用时才报错 | `rust/teesim-km/src/attest.rs` |
| 协议兼容 | `algorithm` 属性大小写敏感；RSA 私钥未解包 PKCS#8 容器 | 算法名大小写无关匹配（`rsa` / `ecdsa` / `ec`）；RSA 自动解包 PKCS#8 并校验 PKCS#1 结构 | `rust/teesim-km/src/attest.rs` |
| 多链选择 | 同一算法含多个 `<Key>` 块时固定取最后一个，可能选中 RKP `orange` 或级别不符的链 | 评分机制：非 `orange` RKP 链加分、证书主题匹配当前目标级别（StrongBox/TEE）加分；`pick` 优先干净链 | `rust/teesim-km/src/attest.rs` |
| 可检测面修复 | 多链 Keybox 中「同级别但 orange」与「跨级别但干净」的取舍不清；无法解析的 `provisioningInfo` 被误当作干净链 | 候选链统一排序：安全级别匹配（+100）> 非 orange/原厂链（+10）> 算法匹配（+1）；`provisioningInfo` 存在但状态不可读一律按非 green 处理；选中非 green 链时输出明确告警日志 | `rust/teesim-km/src/attest.rs` |
| 可检测面说明 | RKP `provisioningInfo` 的 `verified_boot_state=orange` 是 Google 对 Keybox 证书签名固定的属性，模块无法改写；外部完整性校验会将其与叶证书 `Verified` 对比并判为签发状态异常 | 模块自动优先选择同 Keybox 中干净的同级别链（green RKP 或原厂链），WebUI 明确提示风险；仅含 orange 链的 Keybox 需更换为 green/原厂 Keybox 才能消除该可检测面 | `rust/teesim-km/src/attest.rs`、`KeyboxDetail.kt`、`module/webroot/js/i18n.js` |
| 可检测面/兼容性缺陷 | RKP `provisioningInfo` key 5 被误读为「verified boot hash」，在采集值无效时会被写入叶证书 `RootOfTrust.verifiedBootHash`，与真实 `ro.boot.vbmeta.digest` 不一致 | 按实际结构将 key 5 识别为不透明的 build metadata（verdict/hash/device type），不再作为 `RootOfTrust` 字段；`verifiedBootHash` 默认始终取本机采集值，仅允许方案显式覆盖 | `KeyboxDetail.kt`、`ProfileDefaults.kt` |
| 兼容性缺陷（上游 #341） | Generation 模式下框架把 `Build` 的 `ATTESTATION_ID_*` 传给参考 TA，与 Keybox/方案身份不一致时整个 generateKey/importKey 失败（`CANNOT_ATTEST_IDS -66`） | 在 TA 入口将请求中的 `ATTESTATION_ID_*` 改写为方案解析出的身份，方案未提供的 ID 丢弃而不是拒绝 | `rust/teesim-km/src/ops.rs` |
| 兼容性缺陷（上游 PR #337） | 无可用 StrongBox 硬件时沿用 TEE 的版本号，可能超过 VINTF 为 `strongbox` 实例声明的上限；StrongBox 版本钳制还会借用 `default` 的 CEILING 并改写原始采集值 | `presentedStrongBoxVersion` 以 `strongbox` 实例自身约束封顶；仅借用 `default` 的 EXACT 约束；钳制结果记录为覆盖项而非覆盖原始采集 | `Harvester.kt`、`Resolver.kt` |
| 稳定性改进（上游 PR #344） | 探针异常时直接删除别名，未验证密钥归属；探针并发可能相互干扰 | `tryLeaf` 串行化；占用别名不覆盖；生成后校验叶证书与当前条目公钥均匹配本次生成的公钥才删除；失败路径不再删除 | `Harvester.kt` |
| 默认值缺陷 | `HardwareInfo` / `RpcInfoV3` 默认带有上游开发标识，`unique_id_hbk` 默认使用 AOSP 示例常量 | 中性化为 `KeyMint` / `Google` / `KeyMint TA`；使用持久化的每设备 32 字节随机 `unique_id_hbk`（`ta_secrets.json`） | `rust/teesim-km/src/lib.rs`、`Resolver.kt` |

## 3. KeyMint 路由、进程隔离与注入安全

| 类别 | 问题点 | 修复方案 | 涉及文件 |
| :--- | :--- | :--- | :--- |
| 路由漏洞点 | `IsHandled` 漏掉 `deviceLocked`（11）、`earlyBootEnded`（12）和 `setAdditionalAttestationInfo`（18），导致这些调用未同步到本地 TA | 补全三个 Binder 事务码路由（已按 `IKeyMintDevice.aidl` 逐一核对序号） | `keymint/keymint_hook.cpp` |
| 协议规范漏洞 | `import_key` 在早期启动阶段仍可导入 `EARLY_BOOT_ONLY` 密钥 | 在 `import_key` 入口无条件拒绝携带 `Tag::EarlyBootOnly` 的导入请求，返回 `EARLY_BOOT_ENDED (-73)` | `rust/teesim-km/src/ops.rs` |
| 早期启动一致性 | `earlyBootEnded` 后对 `/rescan` 或晚注入新建的 TA 未同步结束状态 | 维护全局原子标记 `g_early_boot_ended`，新建 TA 时补发 `teesim_km_early_boot_ended` 并在路由层兜底拦截 | `keymint/keymint_router.cpp` |
| 子进程覆盖缺口 | 隔离服务（appId `90000..99999`）、SDK Sandbox / App Zygote（`20000..29999`）UID 未包含在作用域内 | `Scope.kt` 扫描 `/proc/<pid>/status` 和 `cmdline` 发现子进程 UID；`keymint_router.cpp` 从 `ATTESTATION_APPLICATION_ID` 动态学习隔离 UID（上限 512） | `Scope.kt`、`keymint_router.cpp` |
| 注入凭据与状态漏洞 | FD 跨进程传递未校验接收方 UID/PID；远程 `dlsym`/`dlopen` 后 `dlerror` 残留可能干扰目标进程后续判断 | 开启 `SO_PASSCRED` 并核对 `SCM_CREDENTIALS`；远程调用 `dlerror` 清空错误状态；修正 `msghdr.msg_controllen` 长度与回读 | `injector/main.cpp` |
| 时序响应异常 | 纯软件 TA 签名/生成返回耗时过短，与硬件 TEE/StrongBox 执行耗时差异明显 | 增加可配置硬件响应时序仿真（默认开启），仅作用于软件 TA 生成与 `begin`（Patch 模式真实硬件调用不受影响） | `keymint/keymint_router.cpp` |

## 4. 数据管理、WebUI 与运维

| 类别 | 问题点 | 修复方案 | 涉及文件 |
| :--- | :--- | :--- | :--- |
| 误判风险 | Harvest 探针使用固定别名，可能覆盖或删除同名的已有密钥 | 每次探测生成 `ks_probe_<16位随机hex>` 临时别名并在读取证书后清理 | `Harvester.kt` |
| 状态误导 | `KeystoreDb.listKeys` 在数据库缺失或表不存在时返回空列表，WebUI 误以为目标应用没有密钥 | 返回可空 `List<JSONObject>?`，异常/缺失时由 `KeyAdmin` 返回明确的 `ok:false` 错误信息 | `KeystoreDb.kt`、`KeyAdmin.kt` |
| 覆盖安装注入失败 | 模块热更新后 ELF 与 DEX 文件继承旧 MCS 分类标签，SELinux 阻止 `keystore2` 加载 | `supervise.sh` 启动时统一恢复 `adb_data_file:s0` 上下文；注入器同时支持 `map_files` ELF 校验识别已删除的暂存副本 | `supervise.sh`、`Injector.kt` |
| WebUI 崩溃风险 | 空方案阻断其他方案保存；保存失败未回滚内存状态导致假成功 | `schema.js` / `validate.js` 允许空方案；所有保存路径检查返回值并在失败时回滚旧配置与 toast 提示 | `schema.js`、`validate.js`、`apps-view.js`、`settings-view.js` |
| 功能失效 | `autoIncludeNewApps` 开启后新装应用不生效：守护进程没有包变更触发，仅在启动/配置变更/手动刷新时重解析；WebUI 也不显示自动纳入的应用 | 新增 `PackageWatch` 守护线程，在启用自动纳入时每 3 秒比较各用户已安装包集合，变化即触发 `resolveAndPush()`；每次解析枚举前记录参考集合，避免解析与安装竞态漏报；WebUI 在应用列表以「自动纳入」徽标显示 `Scope.autoUids` | `PackageWatch.kt`、`App.kt`、`apps-view.js`、`i18n.js`、`app.css` |
