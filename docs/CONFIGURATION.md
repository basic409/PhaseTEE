# 配置指南（`config.json`）

配置文件路径：`/data/adb/teesim/config.json`（权限 `0600`）。  
守护进程通过 `FileObserver` 监听目录变化（含 `.xml` 文件变更），保存后自动校验、推送并触发预存密钥重签（`ReAttest`）。校验失败时保留上一份可用配置继续运行。

## 1. 顶层字段

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `version` | `number` | `1` | 配置模式版本，当前固定为 `1` |
| `profiles` | `object` | 必填 | 以方案 ID 为键的配置对象（方案 ID 限制 `^[A-Za-z0-9_-]{1,32}$`） |
| `strongBox.forceBroken` | `boolean` | `false` | 对目标应用呈现 StrongBox 不可用（原生返回 `HARDWARE_TYPE_UNAVAILABLE` 并回退 TEE） |
| `stealth.timingModel` | `boolean` | `true` | 为软件 TA 密钥生成与 `begin` 操作模拟硬件响应耗时区间 |

## 2. 方案字段（`profiles.<id>`）

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `keybox` | `string` | `"keybox.xml"` | 主 Keybox 文件名（相对 `/data/adb/teesim/`，须匹配 `*.xml` 且真实存在） |
| `keyboxStrongBox` | `string` | `""` | 可选的 StrongBox 专用 Keybox 文件名；留空则共享主 Keybox；非空时必须与 `keybox` 不同 |
| `mode` | `"patch"` / `"generation"` | `"patch"` | 证书签发模式（见 README 模式对比表） |
| `applyProperties` | `boolean` | `false` | 将方案覆盖字段写入系统属性（最多一个方案开启） |
| `patchLevel.system` | `string` | `"system_property"` | 系统补丁级别：`system_property` / `harvested` / `today` / `YYYY-MM` / `YYYY-MM-DD` |
| `patchLevel.vendor` | `string` | `"system_property"` | Vendor 补丁级别（同上） |
| `patchLevel.boot` | `string` | `"system_property"` | Boot 补丁级别（同上） |
| `osVersion` | `string` | `""` | OS 版本：`""`（默认采集值）/ `system_property` / `16` / `16.0.0` |
| `brand` / `device` / `product` / `manufacturer` / `model` / `serial` | `string` | `""` | 设备与构建标识覆盖；留空时按 `ProfileDefaults` 对齐 Keybox `provisioningInfo` 或采集值 |
| `imei` / `imei2` / `meid` | `string` | `""` | ID 证明字段；留空默认声明本机/策略采集值 |
| `verifiedBootHash` | `string` | `""` | 64 位十六进制 SHA-256（不能全零）；留空优先使用设备实时采集的 `ro.boot.vbmeta.digest` |
| `apps` | `string[]` | `[]` | 目标应用条目列表（见下方格式表），允许为空方案（不参与路由） |
| `autoIncludeNewApps` | `boolean` | `false` | 自动纳入基线之后新安装的用户应用（全配置最多一个方案开启）；守护进程 `PackageWatch` 会持续监视包变化并自动重新解析，新装应用通常数秒内生效，WebUI 以「自动纳入」徽标显示 |

### `apps[]` 支持的条目格式

| 格式 | 示例 | 含义 |
| :--- | :--- | :--- |
| 包名 | `"com.google.android.gms"` | 主用户（user 0）下的该应用 |
| 包名 `@` 用户 ID | `"com.android.vending@10"` | Android 多用户 / 工作资料（user 10）下的该应用 |
| 原始 UID | `"uid:10123"` | 精确匹配指定调用方 UID（适用于无固定包名或特殊系统调用方） |

> 不同方案不能声明相同的 `apps[]` 条目，也不能解析到同一个调用方 UID（守护进程会在 `ConfigStore` 与 WebUI 双层拦截冲突）。

## 3. StrongBox 策略组合

| 目标状态 | 配置方式 | 效果 |
| :--- | :--- | :--- |
| StrongBox 与 TEE 使用不同批次证书（推荐硬件形态） | `keybox: "keybox.xml"` + `keyboxStrongBox: "strongbox.xml"` | TEE 与 StrongBox 各自使用独立 TA 和独立批次证书签发 |
| 设备存在 StrongBox，但未获取到独立 StrongBox Keybox | 开启 `strongBox.forceBroken: true`（WebUI「StrongBox 与兼容策略」开关） | `keystore2` 对目标应用原生报 `No such security level.`，应用自动回退 TEE |
| 不特殊处理（默认兼容旧配置） | 保持 `strongBox.forceBroken: false` 且 `keyboxStrongBox: ""` | StrongBox 级别共享主 Keybox（存在 TEE/StrongBox 证书签发者相同的局限） |

> `strongBox.forceBroken` 优先级高于所有方案的 `keyboxStrongBox`。当开关开启时，WebUI 会同时禁用 StrongBox Keybox 输入框。

## 4. 完整示例

```json
{
  "version": 1,
  "strongBox": {
    "forceBroken": false
  },
  "stealth": {
    "timingModel": true
  },
  "profiles": {
    "default": {
      "keybox": "keybox.xml",
      "keyboxStrongBox": "strongbox.xml",
      "mode": "patch",
      "patchLevel": {
        "system": "system_property",
        "vendor": "system_property",
        "boot": "system_property"
      },
      "osVersion": "",
      "brand": "",
      "device": "",
      "product": "",
      "manufacturer": "",
      "model": "",
      "serial": "",
      "imei": "",
      "meid": "",
      "imei2": "",
      "apps": [
        "com.google.android.gms",
        "com.android.vending",
        "io.github.vvb2060.keyattestation"
      ],
      "autoIncludeNewApps": false,
      "applyProperties": false
    }
  }
}
```
