### 更新内容

- **修复「选择应用」页面空白 Bug**
  - 修复 `apps-view.js` 中 `promptNewProfile` / `promptManualAdd` 等处理器在初始化前被引用触发 `ReferenceError` 导致「选择应用」页无法渲染的问题。
  - 补齐手动添加弹窗缺失的 `common.add` 中英文文案，加载期间增加加载占位提示；列表默认按「已选应用 → 用户应用 → 系统应用」排序，便于快速查找与勾选。
  - 补充 WebUI 视图渲染与 i18n 键完整性自动化测试，防止此类运行时空白回归。

### 校验
- WebUI 单元测试与视图渲染冒烟测试：`node --test module/webroot/tests/domain.test.mjs` (5/5 pass)
- 全部 JS 模块语法检查与 LF 行尾校验通过
