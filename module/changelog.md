### v1.2.0 更新内容

新功能与体验优化：

- **T.A.K.R. 在线 Keybox 中心（优先 RKP green）**
  - 新增 `TakrClient` 与守护进程接口（`GET /takr/candidates`、`POST /takr/install`、`POST /takr/import-download`），对接 `https://keybox.kowx712.cc`。
  - 仅筛选有效条目并按 4 档策略排序，严格优先推荐 `is_rkp=true` 且 `vb_state=green`（含 `validated_attested_entity`、非 lost）的硬件 Keybox；对不可变的 `/rkp` 元数据做按 ID 永久磁盘缓存，并对 HTTP `429` 限流做节流探测与优雅降级。
  - 在浏览器完成站点 Turnstile 人机校验后，切回 WebUI 可一键扫描并校验 `Download` 目录中最新下载的 XML，自动写入 `/data/adb/teesim/keybox.xml`（`0600`）、激活 `config.json` 并触发 `rescan`；同时支持粘贴临时下载链接（仅允许 `https://keybox.kowx712.cc/api/download/...`）直装。
  - 修复下载目录自动识别：递归遍历 `Download` 及浏览器子目录（如 `Browser`、`UCDownloads`、`Quark/Download`），识别 `Keybox (1)` / `Keybox（1）` 等重名版本，先逐一执行完整 `KeyboxInspector` 可用性校验（私钥匹配、证书链签名、Google 根、吊销与过期状态），过滤不可用文件后再自动择优启用最新、最佳（优先 RKP `green`）的 Keybox。
- **新手引导与一键推荐配置**
  - 主页新增 4 项就绪检查卡（Hook 状态 / 有效 Keybox / 目标应用 / StrongBox 与签发策略），未就绪时提供直达入口。
  - 新增三步配置向导（`1. Keybox → 2. 应用预设 → 3. 策略一键应用`），自动匹配本机已安装的 Google 核心套件与常见完整性检测工具，自动跳过其他方案已占用的包名，并在无独立 StrongBox Keybox 时自动启用 StrongBox 回退与硬件时序仿真。
  - 主页与设置页均新增「在线获取 / 更新 Keybox」与「新手引导」入口，补齐中英双语词条。
- **独立解析脚本与测试覆盖**
  - 新增纯标准库脚本 `scripts/takr_keybox.py` 与单元测试 `scripts/test_takr_keybox.py`（5 项单测通过）。
  - WebUI 新增 `setup.js`、`takr-sheet.js`、`onboarding-sheet.js` 单元测试（17 项单测通过）。
