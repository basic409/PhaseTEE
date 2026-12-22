// Bilingual i18n module (zh-CN default, en secondary).
// Pure dictionary + DOM helper; no network, no external resources.

const STORAGE_KEY = "teesim_lang";

export const MESSAGES = {
  "zh-CN": {
    "app.title": "PhaseTEE",
    "common.checking": "检查中…",
    "common.running": "运行中",
    "common.unreachable": "未连接",
    "common.save": "保存",
    "common.cancel": "取消",
    "common.close": "关闭",
    "common.confirm": "确认",
    "common.delete": "删除",
    "common.rename": "重命名",
    "common.edit": "编辑",
    "common.add": "添加",
    "common.refresh": "刷新",
    "common.retry": "重试",
    "common.loading": "加载中…",
    "common.empty": "暂无数据",
    "common.copy": "复制",
    "common.copied": "已复制",
    "common.ok": "正常",
    "common.unknown": "未知",
    "common.enabled": "已启用",
    "common.disabled": "未启用",
    "nav.overview": "总览",
    "nav.profiles": "方案",
    "nav.keyboxes": "密钥盒",
    "nav.keys": "密钥",
    "nav.logs": "日志",
    "overview.hero_title": "KeyMint 证明模拟服务",
    "overview.hero_desc": "基于上游 TEESimulator 的 PhaseRoot 原生分支，内置中英双语离线 WebUI 与多项抗检测修复。",
    "overview.metric_profiles": "方案数量",
    "overview.metric_apps": "覆盖应用",
    "overview.metric_keybox": "密钥盒",
    "overview.metric_hook": "注入状态",
    "overview.guide_title": "快速上手",
    "overview.guide_sub": "三步完成证明模拟配置",
    "overview.step1": "导入密钥盒（Keybox）",
    "overview.step2": "创建方案并选择目标应用",
    "overview.step3": "确认守护进程与 Hook 已就绪",
    "overview.actions_title": "快捷操作",
    "overview.btn_rescan": "重新扫描应用",
    "overview.btn_report": "导出诊断包",
    "overview.btn_clear_usage": "清空频率统计",
    "overview.overrides_title": "Harvest 覆盖项",
    "overview.overrides_sub": "覆盖设备采集到的安全补丁级别或 Verified Boot 哈希（仅影响未显式填写的字段）",
    "overview.overrides_save": "保存覆盖项",
    "overview.overrides_saved": "覆盖项已保存",
    "profiles.title": "证明方案",
    "profiles.sub": "每个方案对应一个密钥盒、签发模式与目标应用列表",
    "profiles.new": "新建方案",
    "profiles.seed": "初始化默认配置",
    "profiles.seed_desc": "当前未找到 config.json，可一键生成默认配置后开始编辑。",
    "profiles.corrupt": "检测到 config.json 格式异常，已拒绝覆盖以防数据丢失。",
    "profiles.empty": "还没有配置任何方案",
    "profiles.auto_include": "自动纳入新安装应用",
    "profiles.apply_props": "同步写入系统属性",
    "profiles.mode_patch": "修补模式（Patch）",
    "profiles.mode_generation": "生成模式（Generation）",
    "profiles.mode_patch_desc": "保留真实硬件密钥，仅用密钥盒重签证明链，检测点更少。",
    "profiles.mode_generation_desc": "在软件层用密钥盒完整生成密钥，支持所有安全级别。",
    "profiles.edit_title": "编辑方案",
    "profiles.new_title": "新建方案",
    "profiles.name_label": "方案名称",
    "profiles.name_help": "仅允许字母、数字、短横线和下划线（1-32 字符）",
    "profiles.keybox_label": "密钥盒文件",
    "profiles.mode_label": "签发模式",
    "profiles.target_apps": "目标应用",
    "profiles.target_apps_help": "支持包名、多用户 com.foo@10 或原始 UID（uid:10123）",
    "profiles.manual_add": "手动添加包名或 UID",
    "profiles.manual_placeholder": "例如 com.example.app 或 uid:10123",
    "profiles.advanced_identity": "设备身份与补丁级别（可选）",
    "profiles.patch_system": "系统安全补丁",
    "profiles.patch_vendor": "厂商安全补丁",
    "profiles.patch_boot": "内核安全补丁",
    "profiles.brand": "品牌 (Brand)",
    "profiles.device": "设备代号 (Device)",
    "profiles.product": "产品名 (Product)",
    "profiles.manufacturer": "厂商 (Manufacturer)",
    "profiles.model": "型号 (Model)",
    "profiles.serial": "序列号 (Serial)",
    "profiles.imei": "IMEI",
    "profiles.imei2": "IMEI2",
    "profiles.meid": "MEID",
    "profiles.os_version": "系统版本 (OS Version)",
    "profiles.vb_hash": "Verified Boot 哈希",
    "profiles.saved": "方案已保存",
    "profiles.deleted": "方案已删除",
    "profiles.seeded": "已生成默认配置",
    "profiles.apps_search": "搜索应用名称或包名…",
    "profiles.filter_all": "全部",
    "profiles.filter_user": "用户应用",
    "profiles.filter_system": "系统应用",
    "profiles.filter_selected": "已选中",
    "profiles.apps_count": "已选 {n} 个",
    "profiles.no_apps_loaded": "尚未加载应用列表，点击刷新",
    "profiles.toggle_auto_include": "自动纳入新安装应用",
    "profiles.toggle_auto_include_desc": "自动覆盖后续新安装且未被其他方案占用的用户应用",
    "profiles.toggle_apply_props": "写入系统属性",
    "profiles.toggle_apply_props_desc": "将本方案证明的设备标识与补丁级别同步写入系统属性（重启恢复）",
    "keyboxes.title": "密钥盒管理",
    "keyboxes.sub": "管理 /data/adb/teesim/*.xml，支持一键验证证书链与吊销状态",
    "keyboxes.import_btn": "导入密钥盒",
    "keyboxes.import_title": "导入 Keybox XML",
    "keyboxes.import_name": "文件名",
    "keyboxes.import_file": "从文件选择",
    "keyboxes.import_xml": "XML 内容",
    "keyboxes.import_placeholder": "粘贴包含 <AndroidAttestation> 或 <Keybox> 的 XML 内容…",
    "keyboxes.import_submit": "保存密钥盒",
    "keyboxes.imported": "密钥盒已导入",
    "keyboxes.inspect_btn": "验证",
    "keyboxes.inspecting": "验证中…",
    "keyboxes.empty": "尚未导入任何密钥盒文件",
    "keyboxes.rkp_title": "远程密钥预配 (RKP)",
    "keyboxes.rkp_sub": "控制 keystore2 是否强制走 RKP；删除 rkp_only 属性可回退到密钥盒",
    "keyboxes.rkp_delete": "删除属性",
    "keyboxes.rkp_restore": "恢复属性",
    "keyboxes.rkp_deleted": "已删除",
    "keyboxes.rkp_active": "生效中",
    "keyboxes.trust_google": "Google 硬件根",
    "keyboxes.trust_aosp": "AOSP 软件根",
    "keyboxes.trust_knox": "Knox 根",
    "keyboxes.trust_unknown": "未知根证书",
    "keyboxes.trust_none": "无",
    "keyboxes.revoked": "已吊销",
    "keyboxes.valid": "有效",
    "keyboxes.inspect_title": "密钥盒详情",
    "keyboxes.vb_state": "RKP 签发启动状态",
    "keyboxes.rkp_vb_warn": "RKP 签发状态非 green（{state}），解锁设备上可能触发 RKP 可信度检测",
    "keys.title": "密钥管理",
    "keys.sub": "查看本模块为目标应用签发的密钥，支持检查证书链与批量删除",
    "keys.tab_db": "Keystore2 数据库",
    "keys.tab_runtime": "运行期密钥",
    "keys.search": "搜索别名、包名或 UID…",
    "keys.delete_selected": "删除选中 ({n})",
    "keys.inspect_btn": "证书详情",
    "keys.empty": "暂无密钥记录",
    "keys.db_unavailable": "当前系统不支持 Keystore2 数据库查询",
    "keys.deleted": "已删除 {n} 个密钥",
    "logs.title": "运行日志",
    "logs.sub": "实时拉取守护进程日志，支持按级别筛选与保存到下载目录",
    "logs.pause": "暂停",
    "logs.resume": "继续",
    "logs.clear": "清屏",
    "logs.save": "保存日志",
    "logs.saved": "日志已保存",
    "logs.search": "搜索日志内容…",
    "logs.empty": "暂无日志输出",
  },
  "en": {
    "app.title": "PhaseTEE",
    "common.checking": "Checking…",
    "common.running": "Running",
    "common.unreachable": "Offline",
    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.close": "Close",
    "common.confirm": "Confirm",
    "common.delete": "Delete",
    "common.rename": "Rename",
    "common.edit": "Edit",
    "common.add": "Add",
    "common.refresh": "Refresh",
    "common.retry": "Retry",
    "common.loading": "Loading…",
    "common.empty": "No data",
    "common.copy": "Copy",
    "common.copied": "Copied",
    "common.ok": "OK",
    "common.unknown": "Unknown",
    "common.enabled": "Enabled",
    "common.disabled": "Disabled",
    "nav.overview": "Overview",
    "nav.profiles": "Profiles",
    "nav.keyboxes": "Keyboxes",
    "nav.keys": "Keys",
    "nav.logs": "Logs",
    "overview.hero_title": "KeyMint Attestation Simulator",
    "overview.hero_desc": "PhaseRoot downstream of upstream TEESimulator with a clean bilingual offline WebUI and anti-detection fixes.",
    "overview.metric_profiles": "Profiles",
    "overview.metric_apps": "Target Apps",
    "overview.metric_keybox": "Keybox",
    "overview.metric_hook": "Hook",
    "overview.guide_title": "Quick Start",
    "overview.guide_sub": "Three steps to finish attestation setup",
    "overview.step1": "Import a Keybox XML",
    "overview.step2": "Create a profile and select target apps",
    "overview.step3": "Confirm daemon and hook are active",
    "overview.actions_title": "Quick Actions",
    "overview.btn_rescan": "Rescan Apps",
    "overview.btn_report": "Export Report",
    "overview.btn_clear_usage": "Clear Usage Stats",
    "overview.overrides_title": "Harvest Overrides",
    "overview.overrides_sub": "Override harvested security patch levels or verified boot hash (blank fields keep defaults)",
    "overview.overrides_save": "Save Overrides",
    "overview.overrides_saved": "Overrides saved",
    "profiles.title": "Profiles",
    "profiles.sub": "Each profile binds a keybox, signing mode, and target app list",
    "profiles.new": "New Profile",
    "profiles.seed": "Seed Default Config",
    "profiles.seed_desc": "No config.json found yet. Seed a default config to start editing.",
    "profiles.corrupt": "config.json is invalid; refusing to overwrite it.",
    "profiles.empty": "No profiles configured yet",
    "profiles.auto_include": "Auto-include new apps",
    "profiles.apply_props": "Apply to system properties",
    "profiles.mode_patch": "Patch",
    "profiles.mode_generation": "Generation",
    "profiles.mode_patch_desc": "Keeps the real hardware key and re-signs attestation with the keybox.",
    "profiles.mode_generation_desc": "Mints keys in software using the keybox at every security level.",
    "profiles.edit_title": "Edit Profile",
    "profiles.new_title": "New Profile",
    "profiles.name_label": "Profile name",
    "profiles.name_help": "1-32 chars: letters, digits, '-' or '_'",
    "profiles.keybox_label": "Keybox file",
    "profiles.mode_label": "Operation mode",
    "profiles.target_apps": "Target apps",
    "profiles.target_apps_help": "Supports package, multi-user pkg@10, or raw uid:10123",
    "profiles.manual_add": "Add package or UID manually",
    "profiles.manual_placeholder": "e.g. com.example.app or uid:10123",
    "profiles.advanced_identity": "Device Identity & Patch Levels (optional)",
    "profiles.patch_system": "System patch",
    "profiles.patch_vendor": "Vendor patch",
    "profiles.patch_boot": "Boot patch",
    "profiles.brand": "Brand",
    "profiles.device": "Device",
    "profiles.product": "Product",
    "profiles.manufacturer": "Manufacturer",
    "profiles.model": "Model",
    "profiles.serial": "Serial",
    "profiles.imei": "IMEI",
    "profiles.imei2": "IMEI2",
    "profiles.meid": "MEID",
    "profiles.os_version": "OS version",
    "profiles.vb_hash": "Verified boot hash",
    "profiles.saved": "Profile saved",
    "profiles.deleted": "Profile deleted",
    "profiles.seeded": "Default config seeded",
    "profiles.apps_search": "Search app name or package…",
    "profiles.filter_all": "All",
    "profiles.filter_user": "User",
    "profiles.filter_system": "System",
    "profiles.filter_selected": "Selected",
    "profiles.apps_count": "{n} selected",
    "profiles.no_apps_loaded": "App list not loaded yet; tap refresh",
    "profiles.toggle_auto_include": "Auto-include new apps",
    "profiles.toggle_auto_include_desc": "Automatically target newly installed unclaimed user apps",
    "profiles.toggle_apply_props": "Apply to system properties",
    "profiles.toggle_apply_props_desc": "Write attested identity and patch levels to device properties until reboot",
    "keyboxes.title": "Keyboxes",
    "keyboxes.sub": "Manage /data/adb/teesim/*.xml with chain and revocation checks",
    "keyboxes.import_btn": "Import Keybox",
    "keyboxes.import_title": "Import Keybox XML",
    "keyboxes.import_name": "Filename",
    "keyboxes.import_file": "Pick from file",
    "keyboxes.import_xml": "XML content",
    "keyboxes.import_placeholder": "Paste XML containing <AndroidAttestation> or <Keybox>…",
    "keyboxes.import_submit": "Save Keybox",
    "keyboxes.imported": "Keybox imported",
    "keyboxes.inspect_btn": "Verify",
    "keyboxes.inspecting": "Verifying…",
    "keyboxes.empty": "No keybox files imported yet",
    "keyboxes.rkp_title": "Remote Key Provisioning (RKP)",
    "keyboxes.rkp_sub": "Control whether keystore2 forces RKP; deleting rkp_only lets keybox fallback work",
    "keyboxes.rkp_delete": "Delete prop",
    "keyboxes.rkp_restore": "Restore prop",
    "keyboxes.rkp_deleted": "Deleted",
    "keyboxes.rkp_active": "Active",
    "keyboxes.trust_google": "Google Hardware Root",
    "keyboxes.trust_aosp": "AOSP Software Root",
    "keyboxes.trust_knox": "Knox Root",
    "keyboxes.trust_unknown": "Unknown Root",
    "keyboxes.trust_none": "None",
    "keyboxes.revoked": "Revoked",
    "keyboxes.valid": "Valid",
    "keyboxes.inspect_title": "Keybox Inspector",
    "keyboxes.vb_state": "RKP Provisioning VB State",
    "keyboxes.rkp_vb_warn": "RKP provisioning state is {state} (not green); may trigger RKP trust checks on unlocked devices",
    "keys.title": "Keys",
    "keys.sub": "Inspect keys minted for target apps and delete them in batch",
    "keys.tab_db": "Keystore2 DB",
    "keys.tab_runtime": "Runtime Keys",
    "keys.search": "Search alias, package, or UID…",
    "keys.delete_selected": "Delete selected ({n})",
    "keys.inspect_btn": "Details",
    "keys.empty": "No keys found",
    "keys.db_unavailable": "Keystore2 database is unavailable on this Android version",
    "keys.deleted": "Deleted {n} keys",
    "logs.title": "Logs",
    "logs.sub": "Live daemon log stream with level filtering and download export",
    "logs.pause": "Pause",
    "logs.resume": "Resume",
    "logs.clear": "Clear",
    "logs.save": "Save Logs",
    "logs.saved": "Logs saved",
    "logs.search": "Filter log text…",
    "logs.empty": "No log entries yet",
  },
};

let currentLang = "zh-CN";
const listeners = new Set();

export function initLang() {
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "zh-CN" || saved === "en") currentLang = saved;
    }
  } catch (_) {
    // ignore storage errors
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLang === "zh-CN" ? "zh-CN" : "en";
  }
  return currentLang;
}

export function getLang() {
  return currentLang;
}

export function setLang(lang) {
  if (lang !== "zh-CN" && lang !== "en") return;
  currentLang = lang;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, lang);
  } catch (_) {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang === "zh-CN" ? "zh-CN" : "en";
    applyI18n(document);
  }
  for (const fn of listeners) {
    try { fn(lang); } catch (_) { /* ignore */ }
  }
}

export function onLangChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key, params) {
  const dict = MESSAGES[currentLang] || MESSAGES["zh-CN"];
  let text = dict[key] ?? MESSAGES["zh-CN"][key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function applyI18n(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = t(el.dataset.i18n);
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
  }
}
