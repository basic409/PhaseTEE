### v1.1.2 更新内容

修复与增强：

- **修复「自动纳入新安装应用」不生效**
  - 根因：守护进程没有包变更触发，`autoIncludeNewApps` 只在启动、配置变更或手动刷新时重解析，安装新应用后不会自动生效；WebUI 也不展示自动纳入的应用。
  - 新增 `PackageWatch` 守护线程：仅在启用自动纳入时每 3 秒比较各 Android 用户的已安装包集合，检测到安装/卸载即调用 `resolveAndPush()`；每次成功推送记录参考集合，空枚举等瞬时失败不会误触发。
  - WebUI 应用列表读取 `/scope` 快照，对守护进程实际自动纳入的 UID 显示「自动纳入 / Auto」徽标，保存后立即刷新。
- **增强隐蔽性（针对 Duck Detector 等检测软件的「异常签发状态 / TEE 环境不可信」）**
  - Keybox 多链择优统一排序：安全级别匹配优先于跨级别链，其次选择原厂（无 `provisioningInfo`）或 `verified_boot_state=green` 的 RKP 链，最后才按算法匹配；无法解析的 `provisioningInfo` 按非 green 处理；选中非 green 链时输出明确告警日志。
  - 修正 RKP `provisioningInfo` 字段映射：key 5 是 Google 未公开嵌套结构的 build metadata，不再误当作 verified boot hash 写入叶证书 `RootOfTrust`；`verifiedBootHash` 默认始终取本机采集值并同步 `ro.boot.vbmeta.digest`。
  - WebUI 对非 green RKP Keybox 给出明确说明：该状态被 Google 对 Keybox 证书的签名固定，模块无法改写；仅含 orange 链的 Keybox 必须更换为 green RKP 或原厂 Keybox 才能消除该检测项。
- **兼容性与稳定性**
  - 合并上游 PR #337 后续强化：`presentedStrongBoxVersion` 按 VINTF `strongbox` 实例自身约束封顶 StrongBox 版本；仅借用 `default` 的 EXACT 约束；钳制结果记录为覆盖项而非改写原始采集。
  - 合并上游 PR #344：Harvester 探针串行化、占用别名不覆盖、校验本次生成公钥后才删除、失败路径不再删除别名。
  - 吸收上游 issue #341 修复：Generation/Import 入口将框架传入的 `ATTESTATION_ID_*` 改写为方案身份，避免 Keybox/方案身份与 `Build` 不一致时 `CANNOT_ATTEST_IDS (-66)`。
  - 上游 PR #331（拒绝 `EARLY_BOOT_ONLY` 导入）与 PR #195（WebUI 国际化）此前版本已合入，本次核对无需重复修改。
- **文档**
  - README 不再固定标注基于 TEES 的具体提交版本，统一表述为「基于 TEES」。

### v1.1.1 更新内容

修复激活并选择 Keybox 后二次打开 WebUI 长时间白屏/加载卡住的问题：

- **修复 `RevocationList` 同步阻塞（根因）**
  - `ensureEntries()` 改为 `cacheLock` 保护下只读取一次磁盘缓存，缓存缺失或过期时统一交由后台 `refreshAsync()` 异步拉取并立即返回现有状态（缺失时为未知），不再阻塞 `KeyAdmin` 的 `GET /keybox/inspect` 线程。
  - 修复离线或 `android.googleapis.com` 不可达时 OkHttp 多 IP 顺序重试（约 64s）超出宿主 30s `prctl` 超时并占满 `prctlDispatcher` 线程池的问题。
  - `refreshing` 与新增 `fetching` 均使用 `AtomicBoolean`，防止并发请求重复发起拉取线程；仅显式 `forceRefresh()`（`?refresh=1`）走同步刷新。
- **WebUI 主页渐进渲染与请求去重**
  - `home-view.js` 首次加载立即显示加载提示，仅等待本地快命令（`refreshStatus`、`loadConfig`、`listKeyboxes`）即渲染主页卡片，不再被 `keysDb` 或 `keyboxInspect` 阻塞白屏。
  - 增加 `loadSeq` / `inspectSeq` 竞态保护与按 Keybox 探测去重；点击“重新扫描应用”强制重新探测。
  - `app.js` 移除启动时与 `switchTab("home")` 重复的 `ctx.refreshStatus()` 调用。
- **测试覆盖**
  - `module/webroot/tests/domain.test.mjs` 新增主页异步渐进渲染、在途探测去重、缓存复用与 `force=true` 强刷回归测试，并排空既有测试中的异步 mock 回调避免 45s 定时器残留。

### 校验
- WebUI 单元测试与语法检查：`node --test module/webroot/tests/domain.test.mjs`（12/12 通过）、`node --check`（全部 JS 零语法错误）
- GitHub Actions CI：`./rust/build.sh clippy` 与 `./gradlew zipRelease zipDebug`。
