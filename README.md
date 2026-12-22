# PhaseTEE

基于进程内 Rust TA（`kmr-ta`）与 `keystore2` Binder 事务拦截的 KeyMint 硬件证明链代理模块，支持 X.509 证明叶证书重签、Keybox 策略隔离与离线 WebUI 管理；下游维护自 [JingMatrix/TEESimulator](https://github.com/JingMatrix/TEESimulator)（`dev` `83f75fc`），当前版本 `1.0.2`。

## 稳定性修复与改进（相对上游 `83f75fc`）

1. **早期启动密钥状态同步（`EARLY_BOOT_ONLY`）**
   - `keymint/keymint_router.cpp`：新增全局早期启动结束标记 `g_early_boot_ended` 与系统属性状态同步（`sys.boot_completed=1` / `init.svc.bootanim=stopped`）；`earlyBootEnded()` 落盘后对 `/rescan` 或晚注入新建的 TA 补发 `teesim_km_early_boot_ended`，并在早期启动结束后拒绝携带 `EARLY_BOOT_ONLY` 的 `generateKey` / `importKey`（返回 `EARLY_BOOT_ENDED`）。
2. **Boot 哈希一致性修复**
   - `ProfileDefaults.kt`：`verifiedBootHash` 默认优先采用当前设备实时采集哈希（`harvest.effectiveBootHash()`，对应 `ro.boot.vbmeta.digest`），仅当采集值无效/全零时才回退到 Keybox 内记录的哈希。
3. **安全补丁级别默认同步**
   - `module/config.default.json` 与 WebUI 默认配置将 `patchLevel` 的 `system` / `vendor` / `boot` 设为 `system_property`，与运行期系统属性保持一致。
4. **RKP Keybox 状态解析与干净证书链优先**
   - `KeyboxDetail.kt` / `KeyboxInspector.kt` 准确解析 RKP `provisioningInfo` 顶层 `key 8`（`vb_state`）、`key 7`（补丁级别）与 `key 4` 存在状态，避免误把 `key 5.1`（`APPROVED`）当成 `vb_state`；WebUI 在非 `green` 时给出状态提示。
   - `rust/teesim-km/src/attest.rs` 在同时包含 RSA 与 EC 的双密钥混合 Keybox 中，优先选用非 `orange` 的干净证书链。
5. **Patch 模式导入稳定性优化**
   - `importKey()` 在 `patch` 模式下对未携带 `ATTESTATION_CHALLENGE` 且无调用方证明密钥的请求直接转发真实 HAL，减少不必要的软件模拟。
6. **Keystore2 批量删密钥卡顿修复**
   - 按 UID 单 `del-batch` 子进程批量顺序删除（多 UID 最多 4 并发），支持 POST JSON body 传 `ids`。
7. **覆盖更新注入稳定性修复**
   - `module/supervise.sh` 启动前统一清理 `$MODDIR/$ABI` 与 `classes.dex` 的 SELinux 上下文为 `u:object_r:adb_data_file:s0`，避免应用内覆盖升级继承 MCS 分类标签导致 `keystore2` 注入失败。

## 模块适配与 WebUI

- `module/module.prop`：`id=phasetee`，`name=PhaseTEE`，数据目录沿用 `/data/adb/teesim`，内置 `updateJson` 供 PhaseRoot Manager 自动检查更新。
- `module/webroot/`：100% 离线、严格 CSP、默认简体中文与清爽浅色主题（暖灰画布 + 纯白卡片 + 翡翠绿点缀，深色主题可按需切换）、顶栏一键中/EN 切换，三页简洁架构（主页 / 选择应用 / 设置）。

## 构建

```bash
./gradlew zipRelease
```

产物输出至 `out/PhaseTEE-<version>-Release.zip`（arm64-v8a）。
