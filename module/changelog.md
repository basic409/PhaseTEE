## PhaseTEE v1.0.0

基于上游 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（`dev` 分支 `83f75fc`）的 PhaseRoot L0 原生下游分支。

### 源码级抗检测修复
- **早期启动密钥限制（`EARLY_BOOT_ONLY`）**：`keymint/keymint_router.cpp` 新增全局早期启动结束锁存 `g_early_boot_ended` 与系统属性探测（`sys.boot_completed=1` / `init.svc.bootanim=stopped`）；`earlyBootEnded()` 落盘后对 `/rescan` / 晚注入新建的 TA 补发 `teesim_km_early_boot_ended`；早期启动结束后拒绝 `generateKey` / `importKey` 携带 `EARLY_BOOT_ONLY`（返回 `EARLY_BOOT_ENDED = -73`）。
- **Boot 哈希一致性**：`ProfileDefaults.kt` 的 `verifiedBootHash` 默认优先使用本机实时采集哈希（对应 `ro.boot.vbmeta.digest`），仅当采集无效/全零时才回退密钥盒内置哈希。
- **补丁级别交叉验证**：`module/config.default.json` 与 WebUI 默认 `patchLevel` 的 `system` / `vendor` / `boot` 全部改为 `system_property`。
- **RKP 可信度提示**：`KeyboxDetail.kt` / `KeyboxInspector.kt` 解析 RKP `provisioningInfo` 中的 `verified boot verdict` 并通过 `/keybox/inspect` 透出 `provisioningVerifiedBootState`；WebUI 在非 `green` 时给出中英双语警告。
- **补丁模式导入优化**：`importKey()` 在 `patch` 模式下对未携带 `ATTESTATION_CHALLENGE` 且无调用方证明密钥的请求直接转发真实 HAL。

### PhaseRoot L0 外壳与全新双语 WebUI
- `id=phasetee`、`name=PhaseTEE`、`version=1.0.0`、`versionCode=100`、`type=l0`、`trusted_avc=true`，移除 Magisk/KernelSU 专用文件，数据目录沿用 `/data/adb/teesim`。
- 100% 离线、严格 CSP、默认简体中文、顶栏一键切换中 / EN、自适应深/浅色主题，5 个页面：总览 / 方案 / 密钥盒 / 密钥 / 日志。

### 校验
- WebUI 单元测试：`node --test module/webroot/tests/domain.test.mjs` (3/3 pass)
- 全部 JS 语法检查通过，全部 shell 脚本 `bash -n` 通过且 LF 行尾
