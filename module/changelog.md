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
