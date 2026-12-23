### 更新内容

- **应用选择与保存链路修复**
  - `apps-view.js` 允许保留尚未选择应用的空方案，避免其他空方案阻断当前方案保存。
  - 新建方案与方案设置统一检查 `saveConfig()` 返回值，保存失败时回滚界面状态并显示具体错误，避免假成功。
  - `schema.js`、`validate.js` 与守护进程 `ConfigStore.kt` 同步放宽空方案校验，同时保留应用格式、跨方案重复和自动纳入唯一性检查。

- **手机与平板 WebUI 布局适配**
  - `app.css` 将筛选 chips、全选按钮和自动纳入开关拆分为响应式分行布局，窄屏下不再互相挤压。
  - 底部 `.dock` 与 `.save-bar` 按视口宽度和 `safe-area-inset-bottom` 自适应，避免导航、保存栏重叠或显示不全。
  - 顶栏、设置项和弹窗操作区补充 `min-width: 0` 与窄屏换行规则，兼容常见手机和平板宽度。

### 校验
- WebUI 单元测试与保存回归测试：`node --test module/webroot/tests/domain.test.mjs`
- 全部 JS 语法检查与 Chrome headless 多宽度布局检查通过。
