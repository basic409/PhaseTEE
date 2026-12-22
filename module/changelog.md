## PhaseTEE v1.0.1

### 更新内容

- **修复原生 Keystore2 批量删密钥卡顿与稳定性问题**
  - 原版删除 N 个密钥会为每个密钥启动一次 `app_process` ART 子进程；现改为按 UID 批量执行（单个 `del-batch` 子进程 + 一次连接顺序删除，多 UID 最多 4 并发），并支持 POST JSON body 传 `ids`，批量删除七八十条密钥瞬间完成。
- **WebUI 彻底重构（三页简洁架构）**
  - **主页**：实时状态、活跃 Keybox、统计卡片与快捷操作（重新扫描 / 管理密钥 / 运行日志 / 导出诊断包）。
  - **选择应用**：独立的一级应用选择器，显示真实应用图标（PhaseRoot 原生 `__pr_icon` 即时加载 + UDS `/icon` 回退）、粘性搜索、分类筛选、多方案切换与悬浮保存栏。
  - **设置**：Keybox 管理（含 RKP `vb_state` 非 `green` 状态提示）、RKP 与 Patch/Generation 模式、极速批量密钥管理、折叠高级配置、运行日志与外观语言。
  - **自然中文文案**：保留 `Keybox` / `RKP` / `Patch` / `Generation` / `Hook` / `UID` 等专有名词，不再生硬翻译。
- **更新源声明**
  - `module.prop` 新增可选字段 `updateJson`，供 PhaseRoot Manager 自动检查模块更新。

### 校验
- WebUI 单元测试：`node --test module/webroot/tests/domain.test.mjs` (3/3 pass)
- 全部 JS 语法检查通过，全部 shell 脚本 `bash -n` 通过且 LF 行尾
