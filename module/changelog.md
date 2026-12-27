### v1.1.2 更新内容

修复与改进：

- **修复密钥管理批量删除提示「已删除 0 个密钥」**
  - 根因：keystore2 的 `keyentry.id` 是随机 64 位整数，WebUI 以字符串无损回传；守护进程解析请求体时却使用 `JSONArray.optLong()`，Android 的 `JSON.toLong(String)` 经 `Double.parseDouble` 舍入超过 2^53 的 id，导致删除时匹配不到任何数据库行。
  - 改为对字符串 id 直接精确解析为 `Long`（`toLongOrNull()`），批量删除恢复生效。
- **修复「自动纳入新安装应用」不生效**
  - 根因：守护进程没有包变更触发，`autoIncludeNewApps` 只在启动、配置变更或手动刷新时重新解析，安装新应用后不会自动生效；WebUI 也不展示自动纳入的应用。
  - 新增 `PackageWatch` 守护线程：仅在启用自动纳入时每 3 秒比较各 Android 用户的已安装包集合，检测到安装/卸载即调用 `resolveAndPush()`；每次解析枚举前记录参考集合，避免解析与安装竞态漏报；空枚举等瞬时失败不会误触发。
  - WebUI 应用列表读取 `/scope` 快照，对守护进程实际自动纳入的 UID 显示「自动纳入 / Auto」徽标，保存后立即刷新。
- **修复证书链签发状态相关的泄漏点与可检测面**
  - 修复 Keybox 多链选择：安全级别匹配优先于跨级别链，其次选择原厂（无 `provisioningInfo`）或 `verified_boot_state=green` 的 RKP 链，最后才按算法匹配；无法解析的 `provisioningInfo` 按非 green 处理；选中非 green 链时输出明确告警日志。
  - 修正 RKP `provisioningInfo` 字段映射：key 5 为 Google 未公开嵌套结构的 build metadata，不再误当作 verified boot hash 写入叶证书 `RootOfTrust`；`verifiedBootHash` 默认始终取本机采集值并同步 `ro.boot.vbmeta.digest`，消除证书声明与运行时摘要不一致的泄漏面。
  - WebUI 对非 green RKP Keybox 给出明确说明：该状态被 Google 对 Keybox 证书的签名固定，模块无法改写；仅含 orange 链的 Keybox 必须更换为 green RKP 或原厂 Keybox 才能消除该可检测面。
- **兼容性与稳定性**
  - 合并上游 PR #337 后续强化：`presentedStrongBoxVersion` 按 VINTF `strongbox` 实例自身约束封顶 StrongBox 版本；仅借用 `default` 的 EXACT 约束；钳制结果记录为覆盖项而非改写原始采集。
  - 合并上游 PR #344：Harvester 探针串行化、占用别名不覆盖、校验本次生成公钥后才删除、失败路径不再删除别名。
  - 吸收上游 issue #341 修复：Generation/Import 入口将框架传入的 `ATTESTATION_ID_*` 改写为方案身份，避免 Keybox/方案身份与 `Build` 不一致时 `CANNOT_ATTEST_IDS (-66)`。
  - 上游 PR #331（拒绝 `EARLY_BOOT_ONLY` 导入）与 PR #195（WebUI 国际化）此前版本已合入，本次核对无需重复修改。
- **文档**
  - README 不再固定标注基于 TEES 的具体提交版本，统一表述为「基于 TEES」。
