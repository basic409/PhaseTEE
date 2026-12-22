# PhaseTEE

基于上游 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（`dev` 分支 `83f75fc`）的 **PhaseRoot L0 原生下游分支**，版本 `1.0.0`。

## 源码级修复（相对上游 `83f75fc`）

1. **早期启动密钥限制（`EARLY_BOOT_ONLY`）**
   - `keymint/keymint_router.cpp`：新增全局早期启动结束标记 `g_early_boot_ended` 与系统属性探测（`sys.boot_completed=1` / `init.svc.bootanim=stopped`）；`earlyBootEnded()` 落盘后，后续通过 `/rescan` 或晚注入新建的 TA 会立即收到 `teesim_km_early_boot_ended`；早期启动结束后拒绝携带 `EARLY_BOOT_ONLY` 的 `generateKey` / `importKey`（返回 `EARLY_BOOT_ENDED`）。
2. **Boot 哈希一致性**
   - `ProfileDefaults.kt`：`verifiedBootHash` 默认优先采用当前设备的实时采集哈希（`harvest.effectiveBootHash()`，对应 `ro.boot.vbmeta.digest`），仅当采集值无效/全零时才回退到密钥盒内记录的哈希。
3. **安全补丁级别交叉验证**
   - `module/config.default.json` 与 WebUI 默认配置将 `patchLevel` 的 `system` / `vendor` / `boot` 默认设为 `system_property`，使证明链中的补丁级别与运行期属性一致。
4. **RKP 证书可信度提示**
   - `KeyboxDetail.kt` / `KeyboxInspector.kt` 解析 RKP `provisioningInfo` 中的 `verified boot verdict` 并通过 `/keybox/inspect` 返回 `provisioningVerifiedBootState`；WebUI 在非 `green` 时给出显著警告。
5. **补丁模式非证明导入转发**
   - `importKey()` 在 `patch` 模式下对未携带 `ATTESTATION_CHALLENGE` 且无调用方证明密钥的请求直接转发真实 HAL，避免不必要的软件模拟。

## PhaseRoot L0 外壳与 WebUI

- `module/module.prop`：`id=phasetee`，`name=PhaseTEE`，`version=1.0.0`，`versionCode=100`，`type=l0`，`trusted_avc=true`。
- 移除 Magisk/KernelSU 专用的 `customize.sh` / `sepolicy.rule` / `hotinstall.sh` / `uninstall.sh` / `update.json`。
- 数据目录沿用 `/data/adb/teesim`（兼容上游 `daemon` 编译期路径）。
- `module/webroot/`：100% 离线、严格 CSP、默认简体中文、顶栏一键中/EN 切换、自适应深/浅色主题，5 个页面（总览 / 方案 / 密钥盒 / 密钥 / 日志）。

## 构建

```bash
./gradlew zipRelease
```

产物输出至 `out/PhaseTEE-1.0.0-Release.zip`（arm64-v8a）。
