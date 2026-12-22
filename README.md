# PhaseTEE

基于上游 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（`dev` 分支 `83f75fc`）的 PhaseRoot 下游分支，当前版本 `1.0.1`。

## 稳定性修复与改进（相对上游 `83f75fc`）

1. **早期启动密钥状态同步（`EARLY_BOOT_ONLY`）**
   - `keymint/keymint_router.cpp`：新增全局早期启动结束标记 `g_early_boot_ended` 与系统属性状态同步（`sys.boot_completed=1` / `init.svc.bootanim=stopped`）；`earlyBootEnded()` 落盘后对 `/rescan` 或晚注入新建的 TA 补发 `teesim_km_early_boot_ended`，并在早期启动结束后拒绝携带 `EARLY_BOOT_ONLY` 的 `generateKey` / `importKey`（返回 `EARLY_BOOT_ENDED`）。
2. **Boot 哈希一致性修复**
   - `ProfileDefaults.kt`：`verifiedBootHash` 默认优先采用当前设备实时采集哈希（`harvest.effectiveBootHash()`，对应 `ro.boot.vbmeta.digest`），仅当采集值无效/全零时才回退到 Keybox 内记录的哈希。
3. **安全补丁级别默认同步**
   - `module/config.default.json` 与 WebUI 默认配置将 `patchLevel` 的 `system` / `vendor` / `boot` 设为 `system_property`，与运行期系统属性保持一致。
4. **RKP 状态解析与提示**
   - `KeyboxDetail.kt` / `KeyboxInspector.kt` 解析 RKP `provisioningInfo` 中的 `verified boot verdict` 并通过 `/keybox/inspect` 返回 `provisioningVerifiedBootState`；WebUI 在非 `green` 时给出状态提示。
5. **Patch 模式导入稳定性优化**
   - `importKey()` 在 `patch` 模式下对未携带 `ATTESTATION_CHALLENGE` 且无调用方证明密钥的请求直接转发真实 HAL，减少不必要的软件模拟。
6. **Keystore2 批量删密钥卡顿修复**
   - 按 UID 单 `del-batch` 子进程批量顺序删除（多 UID 最多 4 并发），支持 POST JSON body 传 `ids`。

## 模块适配与 WebUI

- `module/module.prop`：`id=phasetee`，`name=PhaseTEE`，数据目录沿用 `/data/adb/teesim`，内置 `updateJson` 供 PhaseRoot Manager 自动检查更新。
- `module/webroot/`：100% 离线、严格 CSP、默认简体中文、顶栏一键中/EN 切换、自适应深/浅色主题，三页简洁架构（主页 / 选择应用 / 设置）。

## 构建

```bash
./gradlew zipRelease
```

产物输出至 `out/PhaseTEE-<version>-Release.zip`（arm64-v8a）。
