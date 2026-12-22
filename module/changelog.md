### 更新内容

- **WebUI 默认浅色主题与细节打磨**
  - 默认切换为清爽浅色风格（暖灰画布 + 纯白分层卡片 + 翡翠绿状态点缀，与 PhaseRoot 视觉统一），移除深蓝霓虹光晕，深色主题保留为设置页与顶栏可选项并保持状态同步。
  - 修复透明应用图标加载后底层首字母透出的显示瑕疵；补全设置页中文文案；高级配置折叠卡片增加展开指示；主页统计卡片支持一键直达应用选择与密钥管理。
- **RKP Keybox 识别与稳定性修复**
  - 修复 `KeyboxDetail` 解析 RKP `provisioningInfo` 时误读 `key 5.1`（`APPROVED`）的问题，现准确读取顶层 `key 8`（`vb_state`）、`key 7`（补丁级别）与 `key 4` 存在状态，并在主页与验证详情中提示非 `green` RKP Keybox。
  - 双密钥（RSA + EC）混合 Keybox 下，TA 签名优先选择非 `orange` 的干净证书链。
- **覆盖更新注入稳定性修复**
  - `supervise.sh` 启动前清理 `$MODDIR/$ABI` 与 `classes.dex` 可能继承的 SELinux MCS 分类标签，修复应用内覆盖升级后 `keystore2` 偶发 `SCM_RIGHTS` 传 fd 失败导致无法注入的问题。

### 校验
- WebUI 单元测试：`node --test module/webroot/tests/domain.test.mjs` (3/3 pass)
- Kotlin 编译检查、全部 JS 模块语法检查与 shell `bash -n` 均通过
