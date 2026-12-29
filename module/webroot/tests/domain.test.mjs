import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGES, t, setLang, getLang } from "../js/i18n.js";
import { emptyConfig, emptyProfile, entryToken, splitEntry, APP_ENTRY_RE, strongBoxOf, stealthOf } from "../js/domain/schema.js";
import { validateConfig, validateProfile } from "../js/domain/validate.js";
import { safeName } from "../js/data/keybox-io.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBROOT_JS = path.resolve(__dirname, "../js");

function walkJs(dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkJs(full));
    else if (ent.isFile() && ent.name.endsWith(".js")) out.push(full);
  }
  return out;
}

function makeDomEnv(pkgPayload, configObj) {
  class El {
    constructor(tag) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.dataset = {};
      this.style = {};
      this.hidden = false;
      this.textContent = "";
      this.className = "";
      this.listeners = {};
      this.classList = {
        add() {},
        remove() {},
        toggle() {},
        contains() { return false; },
      };
    }
    setAttribute(k, v) { this.attrs[k] = v; }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(c) { this.children.push(c); return c; }
    append(...cs) { this.children.push(...cs); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    remove() {}
    querySelector(sel) {
      if (sel.startsWith(".")) {
        const cls = sel.slice(1);
        return findEl(this, (el) => String(el.className || "").split(/\s+/).includes(cls));
      }
      return null;
    }
    querySelectorAll() { return []; }
    scrollIntoView() {}
    set innerHTML(v) { this.children = []; }
  }
  const byId = new Map();
  const mk = (id) => {
    if (!byId.has(id)) byId.set(id, new El("div"));
    return byId.get(id);
  };
  globalThis.document = {
    createElement: (tag) => new El(tag),
    createTextNode: (s) => s,
    getElementById: (id) => mk(id),
    querySelectorAll: () => [],
    documentElement: { lang: "zh-CN", dataset: { theme: "light" } },
  };
  globalThis.window = {
    ksu: {
      exec(cmd, _opt, cb) {
        let out = "{}";
        if (cmd.includes("/packages")) out = JSON.stringify(pkgPayload);
        else if (cmd.includes("admin.token")) out = "tok";
        else if (cmd.includes("config.json")) out = JSON.stringify(configObj);
        else if (cmd.includes("/rescan")) out = JSON.stringify({ ok: true });
        setTimeout(() => globalThis.window[cb](0, out, ""), 1);
      },
    },
  };
  return { El, byId };
}

test("i18n dictionary parity and natural terminology", () => {
  const zh = Object.keys(MESSAGES["zh-CN"]).sort();
  const en = Object.keys(MESSAGES["en"]).sort();
  assert.deepEqual(en, zh);
  assert.equal(t("nav.home"), "主页");
  assert.equal(t("nav.apps"), "选择应用");
  assert.equal(t("nav.settings"), "设置");
  // Keybox must stay Keybox, never 密钥盒
  for (const v of Object.values(MESSAGES["zh-CN"])) {
    assert.ok(!String(v).includes("密钥盒"), `unexpected 密钥盒 in: ${v}`);
  }
  setLang("en");
  assert.equal(getLang(), "en");
  assert.equal(t("nav.home"), "Home");
  setLang("zh-CN");
});

test("all WebUI t() keys exist in i18n dictionary", () => {
  const zh = new Set(Object.keys(MESSAGES["zh-CN"]));
  const en = new Set(Object.keys(MESSAGES["en"]));
  const missing = [];
  for (const file of walkJs(WEBROOT_JS)) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bt\(\s*["']([^"']+)["']/g)) {
      const key = m[1];
      if (!zh.has(key) || !en.has(key)) {
        missing.push(`${path.relative(WEBROOT_JS, file)}: ${key}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("schema defaults and config validation", () => {
  const cfg = emptyConfig();
  assert.equal(validateConfig(cfg).ok, true);

  const p = emptyProfile();
  assert.equal(p.patchLevel.system, "system_property");
  assert.equal(p.patchLevel.vendor, "system_property");
  assert.equal(p.patchLevel.boot, "system_property");
  p.keybox = "keybox.xml";
  p.apps = ["com.example.app", "com.foo@10", "uid:10123"];
  p.mode = "patch";
  cfg.profiles.demo = p;
  assert.equal(validateConfig(cfg).ok, true);

  // Duplicate app across profiles fails
  const p2 = emptyProfile();
  p2.keybox = "keybox.xml";
  p2.apps = ["com.example.app"];
  cfg.profiles.dup = p2;
  const bad = validateConfig(cfg);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.msg.includes("claimed")));

  // Invalid name fails
  assert.ok(validateProfile("bad name!", p).length > 0);

  // Entry helpers
  assert.equal(entryToken("com.foo", 10), "com.foo@10");
  assert.deepEqual(splitEntry("com.foo@10"), { pkg: "com.foo", userId: 10 });
  assert.equal(APP_ENTRY_RE.test("uid:10123"), true);

  // Empty profiles are valid inactive scopes and must not block saving another profile
  const cfgEmptyProfile = emptyConfig();
  const emptyP = emptyProfile();
  emptyP.apps = [];
  cfgEmptyProfile.profiles.empty = emptyP;
  assert.equal(validateConfig(cfgEmptyProfile).ok, true);
  assert.equal(validateProfile("empty", emptyP).length, 0);
});

test("empty profile does not block saving another profile", async () => {
  const manyApps = Array.from({ length: 412 }, (_, i) => `com.example.app${i}`);
  const sampleConfig = {
    version: 1,
    profiles: {
      "1": {
        keybox: "keybox.xml",
        mode: "patch",
        apps: [],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: manyApps.slice(0, 1),
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const samplePackages = {
    ok: true,
    apps: manyApps.map((pkg, i) => ({ uid: 20000 + i, userId: 0, packages: [pkg], label: `App ${i}`, system: false })),
  };
  const { El, byId } = makeDomEnv(samplePackages, sampleConfig);
  const toastEl = new El("div");
  byId.set("toast", toastEl);
  let rescanCalls = 0;
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    assert.equal(typeof cb, "string", "KSU callback must be a global function name string");
    if (cmd.includes("/rescan")) {
      rescanCalls++;
      setTimeout(() => globalThis.window[cb](0, JSON.stringify({ ok: true }), ""), 1);
      return;
    }
    let out = "{}";
    if (cmd.includes("/packages")) out = JSON.stringify(samplePackages);
    else if (cmd.includes("admin.token")) out = "tok";
    else if (cmd.includes("config.json")) out = JSON.stringify(sampleConfig);
    setTimeout(() => globalThis.window[cb](0, out, ""), 1);
  };
  const savedConfigs = [];
  const ctx = {
    refreshStatus: async () => ({ daemonRunning: true, hookActive: true, hook: "keymint" }),
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: async (config) => {
      savedConfigs.push(JSON.parse(JSON.stringify(config)));
      return { ok: true };
    },
    openApps() {},
    openKeysSheet() {},
    openLogsSheet() {},
    openKeyboxImport() {},
    openKeyboxInspect() {},
  };
  const { createAppsView } = await import("../js/views/apps-view.js");
  const mount = document.createElement("section");
  await createAppsView(mount, ctx).load();
  const defaultPill = findEl(mount, (el) => el.textContent === "default");
  assert.ok(defaultPill, "default profile pill should render");
  await clickEl(defaultPill);
  const selectAllBtn = findEl(mount.children[1], (el) => String(el.className || "").includes("select-all-btn"));
  await clickEl(selectAllBtn);
  const saveBar = mount.children[3];
  const saveBtn = findEl(saveBar, (el) => el.textContent === "保存并应用");
  assert.ok(saveBtn, "save button should render");
  await clickEl(saveBtn);
  assert.equal(savedConfigs.length, 1, "config should be written despite empty profile");
  assert.equal(savedConfigs[0].profiles.default.apps.length, 412);
  assert.deepEqual(savedConfigs[0].profiles["1"].apps, []);
  assert.equal(rescanCalls, 1, "successful save should rescan daemon");
  assert.equal(toastEl.textContent, "配置已保存并生效");
});

test("apps view new profile save failure rolls back active profile", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const { El, byId } = makeDomEnv({ ok: true, apps: [] }, sampleConfig);
  const toastEl = new El("div");
  byId.set("toast", toastEl);
  const ctx = {
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: async () => ({ ok: false, error: "disk full" }),
  };
  const { createAppsView } = await import("../js/views/apps-view.js");
  const mount = document.createElement("section");
  await createAppsView(mount, ctx).load();
  const newBtn = findEl(mount, (el) => String(el.textContent || "").includes("新建方案"));
  assert.ok(newBtn, "new profile button should render");
  await clickEl(newBtn);
  const modalRoot = document.getElementById("modal-root");
  const input = findEl(modalRoot, (el) => el.tag === "input");
  const saveBtn = findEl(modalRoot, (el) => el.textContent === "保存");
  assert.ok(input && saveBtn, "new profile sheet should render");
  input.value = "work";
  await clickEl(saveBtn);
  assert.equal(sampleConfig.profiles.work, undefined, "failed new profile should be rolled back");
  assert.equal(toastEl.textContent, "保存失败：disk full");
});

test("keybox safeName sanitization", () => {
  assert.equal(safeName("mykeybox"), "mykeybox.xml");
  assert.equal(safeName("../../etc/passwd.xml"), "passwd.xml");
  assert.equal(safeName("..bad.xml"), null);
  assert.equal(safeName("valid-key_1.xml"), "valid-key_1.xml");
});

test("views mount and render without runtime errors", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const samplePackages = {
    ok: true,
    apps: [
      { uid: 10001, userId: 0, packages: ["com.android.systemui"], label: "System UI", system: true },
      { uid: 10002, userId: 0, packages: ["com.example.selected"], label: "Selected App", system: false },
      { uid: 10003, userId: 0, packages: ["com.example.user"], label: "User App", system: false },
    ],
  };
  makeDomEnv(samplePackages, sampleConfig);

  const ctx = {
    refreshStatus: async () => ({ daemonRunning: true, hookActive: true, hook: "keymint" }),
    loadConfig: async () => ({ ok: true, config: sampleConfig }),
    saveConfig: async () => ({ ok: true }),
    openApps() {},
    openKeysSheet() {},
    openLogsSheet() {},
    openKeyboxImport() {},
    openKeyboxInspect() {},
  };

  const { createHomeView } = await import("../js/views/home-view.js");
  const homeMount = document.createElement("section");
  await createHomeView(homeMount, ctx).load();
  assert.ok(homeMount.children.length > 0, "home view should mount content");
  await new Promise((r) => setTimeout(r, 15));

  const { createAppsView } = await import("../js/views/apps-view.js");
  const appsMount = document.createElement("section");
  await createAppsView(appsMount, ctx).load();
  assert.ok(appsMount.children.length > 0, "apps view should mount content");
  const listHost = appsMount.children[2];
  assert.equal(listHost.children.length, 3, "apps view should render all sample apps");
  // Selected app sorted first, then user app, then system app
  assert.equal(listHost.children[0].children[1].children[0].children[0].textContent, "Selected App");
  assert.equal(listHost.children[1].children[1].children[0].children[0].textContent, "User App");
  assert.equal(listHost.children[2].children[1].children[0].children[0].textContent, "System UI");

  const { createSettingsView } = await import("../js/views/settings-view.js");
  const settingsMount = document.createElement("section");
  await createSettingsView(settingsMount, ctx).load();
  assert.ok(settingsMount.children.length > 0, "settings view should mount content");
});

function findEl(root, predicate) {
  if (!root) return null;
  if (predicate(root)) return root;
  for (const child of root.children || []) {
    const hit = findEl(child, predicate);
    if (hit) return hit;
  }
  return null;
}

function clickEl(el) {
  return Promise.all((el.listeners.click || []).map((fn) => fn()));
}

test("apps view select-visible and save error handling", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const samplePackages = {
    ok: true,
    apps: [
      { uid: 10001, userId: 0, packages: ["com.android.systemui"], label: "System UI", system: true },
      { uid: 10002, userId: 0, packages: ["com.example.selected"], label: "Selected App", system: false },
      { uid: 10003, userId: 0, packages: ["com.example.user"], label: "User App", system: false },
    ],
  };
  const { El, byId } = makeDomEnv(samplePackages, sampleConfig);
  const toastEl = new El("div");
  byId.set("toast", toastEl);
  const rescanLog = [];
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    if (cmd.includes("/rescan")) {
      rescanLog.push(cmd);
      setTimeout(() => globalThis.window[cb](0, JSON.stringify({ ok: true }), ""), 1);
      return;
    }
    let out = "{}";
    if (cmd.includes("/packages")) out = JSON.stringify(samplePackages);
    else if (cmd.includes("admin.token")) out = "tok";
    else if (cmd.includes("config.json")) out = JSON.stringify(sampleConfig);
    setTimeout(() => globalThis.window[cb](0, out, ""), 1);
  };
  const savedConfigs = [];
  let saveImpl = async (config) => {
    savedConfigs.push(JSON.parse(JSON.stringify(config)));
    return { ok: true };
  };
  const ctx = {
    refreshStatus: async () => ({ daemonRunning: true, hookActive: true, hook: "keymint" }),
    loadConfig: async () => ({ ok: true, config: sampleConfig }),
    saveConfig: (config) => saveImpl(config),
    openApps() {},
    openKeysSheet() {},
    openLogsSheet() {},
    openKeyboxImport() {},
    openKeyboxInspect() {},
  };
  const { createAppsView } = await import("../js/views/apps-view.js");
  const mount = document.createElement("section");
  await createAppsView(mount, ctx).load();
  const toolbar = mount.children[1];
  const selectAllBtn = findEl(toolbar, (el) => String(el.className || "").includes("select-all-btn"));
  assert.ok(selectAllBtn, "select-all button should render");

  await clickEl(selectAllBtn);
  let saveBar = mount.children[3];
  assert.equal(saveBar.hidden, false, "select-all should mark config dirty");
  assert.equal(findEl(saveBar, (el) => el.textContent === "已修改 3 项")?.textContent, "已修改 3 项");
  assert.equal(findEl(mount.children[1], (el) => String(el.className || "").includes("select-all-btn"))?.textContent, "取消全选当前");

  await clickEl(findEl(mount.children[1], (el) => String(el.className || "").includes("select-all-btn")));
  saveBar = mount.children[3];
  assert.equal(findEl(saveBar, (el) => el.textContent === "已修改 0 项")?.textContent, "已修改 0 项");
  assert.equal(findEl(mount.children[1], (el) => String(el.className || "").includes("select-all-btn"))?.textContent, "全选当前");

  await clickEl(findEl(mount.children[1], (el) => String(el.className || "").includes("select-all-btn")));
  saveBar = mount.children[3];
  const saveBtn = findEl(saveBar, (el) => el.textContent === "保存并应用");
  assert.ok(saveBtn, "save button should render");
  saveImpl = async () => { throw new Error("disk busy"); };
  await clickEl(saveBtn);
  saveBar = mount.children[3];
  assert.equal(saveBar.hidden, false, "failed save should keep dirty state");
  assert.equal(toastEl.textContent, "保存失败：disk busy");

  saveImpl = async (config) => {
    savedConfigs.push(JSON.parse(JSON.stringify(config)));
    return { ok: true };
  };
  await clickEl(findEl(saveBar, (el) => el.textContent === "保存并应用"));
  saveBar = mount.children[3];
  assert.equal(saveBar.hidden, true, "successful save should clear dirty state");
  assert.equal(rescanLog.length, 1, "successful save should request daemon rescan");
  assert.equal(savedConfigs.length, 1);
  assert.deepEqual([...savedConfigs[0].profiles.default.apps].sort(), ["com.android.systemui", "com.example.selected", "com.example.user"].sort());
  assert.equal(toastEl.textContent, "配置已保存并生效");
});

test("settings view keybox save failure restores config and reports error", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const { El, byId } = makeDomEnv({ ok: true, apps: [] }, sampleConfig);
  const toastEl = new El("div");
  byId.set("toast", toastEl);
  const originalExec = globalThis.window.ksu.exec;
  let rescanCalls = 0;
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    if (cmd.includes("/rescan")) {
      rescanCalls++;
      setTimeout(() => globalThis.window[cb](0, JSON.stringify({ ok: true }), ""), 1);
      return;
    }
    if (cmd.includes("*.xml")) {
      setTimeout(() => globalThis.window[cb](0, "keybox.xml\nnew.xml\n", ""), 1);
      return;
    }
    if (cmd.includes("config.json")) {
      setTimeout(() => globalThis.window[cb](0, JSON.stringify(sampleConfig), ""), 1);
      return;
    }
    originalExec(cmd, _opt, cb);
  };
  let saveCalls = 0;
  let saveImpl = async () => {
    saveCalls++;
    return { ok: false, error: "write denied" };
  };
  const ctx = {
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: (config) => saveImpl(config),
    openLogsSheet() {},
  };
  const { createSettingsView } = await import("../js/views/settings-view.js");
  const mount = document.createElement("section");
  await createSettingsView(mount, ctx).load();
  const useBtn = findEl(mount, (el) => el.textContent === "启用");
  assert.ok(useBtn, "keybox use button should render");
  await clickEl(useBtn);
  assert.equal(saveCalls, 1);
  assert.equal(rescanCalls, 0, "failed save should not rescan");
  assert.equal(toastEl.textContent, "保存失败：write denied");
  assert.equal(sampleConfig.profiles.default.keybox, "keybox.xml");

  saveImpl = async (config) => {
    saveCalls++;
    sampleConfig.profiles.default.keybox = config.profiles.default.keybox;
    return { ok: true };
  };
  const useAgain = findEl(mount, (el) => el.textContent === "启用");
  assert.ok(useAgain, "keybox use button should render again after rollback");
  await clickEl(useAgain);
  assert.equal(saveCalls, 2);
  assert.equal(rescanCalls, 1, "successful save should rescan daemon");
  assert.equal(toastEl.textContent, "设置已保存");
  assert.equal(sampleConfig.profiles.default.keybox, "new.xml");
  globalThis.window.ksu.exec = originalExec;
});

test("StrongBox and stealth config defaults, backward compat, and validation", () => {
  const cfg = emptyConfig();
  assert.deepEqual(cfg.strongBox, { forceBroken: false });
  assert.deepEqual(cfg.stealth, { timingModel: true });
  assert.equal(emptyProfile().keyboxStrongBox, "");

  const legacy = { version: 1, profiles: { p: { keybox: "keybox.xml", mode: "patch", apps: ["com.a"] } } };
  assert.deepEqual(strongBoxOf(legacy), { forceBroken: false });
  assert.deepEqual(stealthOf(legacy), { timingModel: true });
  assert.equal(validateConfig(legacy).ok, true);

  assert.equal(validateConfig({ version: 1, strongBox: [], profiles: {} }).ok, false);
  assert.equal(validateConfig({ version: 1, stealth: "yes", profiles: {} }).ok, false);

  const a = emptyProfile(); a.keybox = "tee.xml"; a.keyboxStrongBox = "sb.xml"; a.apps = ["com.a"];
  const b = emptyProfile(); b.keybox = "tee.xml"; b.keyboxStrongBox = "sb.xml"; b.apps = ["com.b"];
  assert.equal(validateConfig({ version: 1, profiles: { a, b } }).ok, true);

  const badFmt = emptyProfile(); badFmt.keybox = "tee.xml"; badFmt.keyboxStrongBox = "../sb.txt";
  assert.ok(validateProfile("badFmt", badFmt).some((e) => e.field === "keyboxStrongBox"));

  const sameKb = emptyProfile(); sameKb.keybox = "tee.xml"; sameKb.keyboxStrongBox = "tee.xml";
  assert.ok(validateProfile("sameKb", sameKb).some((e) => e.field === "keyboxStrongBox"));
});

test("settings view stealth & StrongBox toggles persist config", async () => {
  const sampleConfig = {
    version: 1,
    strongBox: { forceBroken: false },
    stealth: { timingModel: true },
    profiles: {
      default: {
        keybox: "keybox.xml",
        keyboxStrongBox: "",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const { El, byId } = makeDomEnv({ ok: true, apps: [] }, sampleConfig);
  byId.set("toast", new El("div"));
  const saved = [];
  const ctx = {
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: async (cfg) => {
      saved.push(JSON.parse(JSON.stringify(cfg)));
      return { ok: true };
    },
    openLogsSheet() {},
  };
  const { createSettingsView } = await import("../js/views/settings-view.js");
  const mount = document.createElement("section");
  await createSettingsView(mount, ctx).load();

  const collectSwitches = () => {
    const card = mount.children.find((c) => findEl(c, (el) => el.textContent === "StrongBox 与兼容策略"));
    assert.ok(card, "stealth card should render");
    const out = [];
    const walk = (n) => {
      if (!n) return;
      if (String(n.className || "").includes("switch")) out.push(n);
      for (const ch of n.children || []) walk(ch);
    };
    walk(card);
    return out;
  };
  const sw1 = collectSwitches();
  assert.equal(sw1.length, 2);
  await clickEl(sw1[0]);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].strongBox.forceBroken, true);

  const sw2 = collectSwitches();
  await clickEl(sw2[1]);
  assert.equal(saved.length, 2);
  assert.equal(saved[1].stealth.timingModel, false);
  // Drain fire-and-forget commitConfig/rescan callbacks before the next test replaces window.
  await new Promise((r) => setTimeout(r, 15));
});

test("home view renders before slow keysDb/keyboxInspect and deduplicates inspect", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        apps: ["com.example.selected"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const { El, byId } = makeDomEnv({ ok: true, apps: [] }, sampleConfig);
  byId.set("toast", new El("div"));

  let inspectCalls = 0;
  let finishInspect = null;
  const pendingKeysDb = [];
  const flushKeysDb = () => {
    while (pendingKeysDb.length > 0) pendingKeysDb.shift()();
  };
  const originalExec = globalThis.window.ksu.exec;
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    if (cmd.includes("/keybox/inspect")) {
      inspectCalls++;
      finishInspect = () => globalThis.window[cb](0, JSON.stringify({
        ok: true,
        provisioningVerifiedBootState: "orange",
      }), "");
      return;
    }
    if (cmd.includes("/keys/db")) {
      pendingKeysDb.push(() => globalThis.window[cb](0, JSON.stringify({
        ok: true,
        keys: [{ id: "1" }, { id: "2" }],
      }), ""));
      return;
    }
    if (cmd.includes("*.xml")) {
      setTimeout(() => globalThis.window[cb](0, "keybox.xml\n", ""), 1);
      return;
    }
    originalExec(cmd, _opt, cb);
  };

  const ctx = {
    refreshStatus: async () => ({ daemonRunning: true, hookActive: true, hook: "keymint" }),
    loadConfig: async () => ({ ok: true, config: sampleConfig }),
    openApps() {},
    openKeysSheet() {},
    openLogsSheet() {},
    openKeyboxImport() {},
    openKeyboxInspect() {},
  };

  const { createHomeView } = await import("../js/views/home-view.js");
  const mount = document.createElement("section");
  const view = createHomeView(mount, ctx);
  await view.load();
  assert.ok(mount.children.length >= 3, "home view should render cards immediately");
  assert.ok(!findEl(mount, (el) => String(el.textContent || "").includes("orange")), "banner absent before inspect completes");

  // Re-entering Home while keyboxInspect is still in flight must not spawn a duplicate call.
  await view.load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(inspectCalls, 1, "in-flight keyboxInspect should be deduplicated");
  assert.ok(pendingKeysDb.length >= 1, "keysDb request should be in flight");
  assert.ok(typeof finishInspect === "function", "keyboxInspect request should be in flight");

  flushKeysDb();
  finishInspect();
  await new Promise((r) => setTimeout(r, 15));
  assert.ok(findEl(mount, (el) => el.textContent === "2"), "key count should update asynchronously");
  assert.ok(findEl(mount, (el) => String(el.textContent || "").includes("orange")), "RKP warning banner should appear after inspect completes");

  // Re-entering Home after a successful inspect skips redundant keyboxInspect; force=true re-runs it.
  finishInspect = null;
  await view.load();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(inspectCalls, 1, "cached keyboxInspect should not re-run on tab re-entry");
  flushKeysDb();
  await new Promise((r) => setTimeout(r, 10));

  finishInspect = null;
  await view.load(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(inspectCalls, 2, "force=true should re-run keyboxInspect");
  flushKeysDb();
  if (finishInspect) finishInspect();
  await new Promise((r) => setTimeout(r, 15));
  globalThis.window.ksu.exec = originalExec;
});

test("apps view shows apps auto-included by the daemon scope snapshot", async () => {
  const sampleConfig = {
    version: 1,
    profiles: {
      default: {
        keybox: "keybox.xml",
        mode: "patch",
        autoIncludeNewApps: true,
        apps: ["com.example.explicit"],
        patchLevel: { system: "system_property", vendor: "system_property", boot: "system_property" },
      },
    },
  };
  const samplePackages = {
    ok: true,
    apps: [
      { uid: 10002, userId: 0, packages: ["com.example.explicit"], label: "Explicit App", system: false },
      { uid: 10003, userId: 0, packages: ["com.example.newapp"], label: "Newly Installed", system: false },
      { uid: 10004, userId: 0, packages: ["com.example.other"], label: "Other App", system: false },
    ],
  };
  const { El, byId } = makeDomEnv(samplePackages, sampleConfig);
  byId.set("toast", new El("div"));
  const originalExec = globalThis.window.ksu.exec;
  const scopePayload = {
    ok: true,
    epoch: 7,
    profiles: [{ id: "default", autoInclude: true, packages: ["com.example.explicit"], explicitUids: [10002], autoUids: [10003] }],
  };
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    if (cmd.includes("/scope")) {
      setTimeout(() => globalThis.window[cb](0, JSON.stringify(scopePayload), ""), 1);
      return;
    }
    originalExec(cmd, _opt, cb);
  };
  const ctx = {
    refreshStatus: async () => ({ daemonRunning: true, hookActive: true, hook: "keymint" }),
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: async () => ({ ok: true }),
    openApps() {}, openKeysSheet() {}, openLogsSheet() {}, openKeyboxImport() {}, openKeyboxInspect() {},
  };
  const { createAppsView } = await import("../js/views/apps-view.js");
  const mount = document.createElement("section");
  await createAppsView(mount, ctx).load();
  const listHost = mount.children[2];
  const autoRow = findEl(listHost, (el) => String(el.className || "").includes("auto-included"));
  assert.ok(autoRow, "the auto-included app should render in the auto state");
  assert.ok(findEl(autoRow, (el) => el.textContent === "自动纳入"), "the auto badge should be shown");
  assert.ok(findEl(autoRow, (el) => el.textContent === "Newly Installed"), "the auto-included app label should be shown");
  assert.ok(!findEl(listHost, (el) => String(el.className || "").includes("auto-included") && findEl(el, (x) => x.textContent === "Other App")), "unowned new apps stay unmarked until the daemon includes them");
  globalThis.window.ksu.exec = originalExec;
});

test("computeSetupStatus evaluates hook, keybox, apps, and policy readiness", async () => {
  const { computeSetupStatus } = await import("../js/domain/setup.js");
  const missing = computeSetupStatus({
    status: { hookActive: false },
    config: emptyConfig(),
    keyboxes: [],
    keyboxInfo: null,
  });
  assert.equal(missing.allReady, false);
  assert.equal(missing.doneCount, 0);
  assert.equal(missing.keyboxState, "missing");

  const rkpWarn = computeSetupStatus({
    status: { hookActive: true },
    config: {
      version: 1,
      strongBox: { forceBroken: true },
      profiles: { default: { keybox: "keybox.xml", mode: "patch", apps: ["com.google.android.gms"] } },
    },
    keyboxes: ["keybox.xml"],
    keyboxInfo: {
      provisioningVerifiedBootState: "orange",
      keys: [{ revoked: false, chainVerified: true, googleSigned: true }],
    },
  });
  assert.equal(rkpWarn.allReady, false);
  assert.equal(rkpWarn.doneCount, 3);
  assert.equal(rkpWarn.keyboxState, "rkp_warn");

  const ready = computeSetupStatus({
    status: { hookActive: true },
    config: {
      version: 1,
      strongBox: { forceBroken: true },
      profiles: { default: { keybox: "keybox.xml", mode: "patch", apps: ["com.google.android.gms"] } },
    },
    keyboxes: ["keybox.xml"],
    keyboxInfo: {
      provisioningVerifiedBootState: "green",
      keys: [{ revoked: false, chainVerified: true, googleSigned: true }],
    },
  });
  assert.equal(ready.allReady, true);
  assert.equal(ready.doneCount, 4);
  assert.equal(ready.keyboxState, "ok");
});

test("buildRecommendedConfig preserves other profile claims and sets defaults", async () => {
  const { buildRecommendedConfig } = await import("../js/domain/setup.js");
  const current = {
    version: 1,
    profiles: {
      default: { keybox: "old.xml", mode: "generation", apps: [] },
      work: { keybox: "work.xml", mode: "patch", apps: ["com.android.vending"] },
    },
  };
  const installed = [
    { packages: ["com.google.android.gms"] },
    { packages: ["com.android.vending"] },
    { packages: ["io.github.vvb2060.keyattestation"] },
  ];
  const { config, addedApps, changesSummary } = buildRecommendedConfig(current, installed, {
    keyboxes: ["keybox.xml"],
  });
  assert.equal(validateConfig(config).ok, true);
  assert.equal(config.profiles.default.mode, "patch");
  assert.equal(config.profiles.default.keybox, "keybox.xml");
  assert.equal(config.strongBox.forceBroken, true);
  assert.equal(config.stealth.timingModel, true);
  assert.ok(addedApps.includes("com.google.android.gms"));
  assert.ok(addedApps.includes("io.github.vvb2060.keyattestation"));
  assert.ok(!addedApps.includes("com.android.vending"), "must skip app claimed by work profile");
  assert.equal(changesSummary.strongBoxFallbackApplied, true);
});

test("openTakrSheet uses openTakrPicker for direct in-module download and supports local import", async () => {
  const { El, byId } = makeDomEnv({ ok: true, apps: [] }, emptyConfig());
  byId.set("toast", new El("div"));
  byId.set("modal-root", new El("div"));
  const originalExec = globalThis.window.ksu.exec;
  const originalPicker = globalThis.window.ksu.openTakrPicker;
  let installedUrl = "";
  let importedCalled = false;
  const mockCandidates = {
    ok: true,
    totalValid: 2,
    rateLimited: false,
    stale: false,
    candidates: [
      {
        id: 84,
        tier: 0,
        badge: "RKP GREEN",
        recommended: true,
        manufacturer: "Google",
        nearestExpiry: "2027-06-01T00:00:00Z",
        keyFormat: "ecdsa",
        downloadCount: 1200,
        pageUrl: "https://keybox.kowx712.cc/?id=84",
      },
      {
        id: 79,
        tier: 2,
        badge: "FACTORY",
        recommended: false,
        manufacturer: "OnePlus",
        nearestExpiry: "2027-01-01T00:00:00Z",
        keyFormat: "rsa",
        downloadCount: 500,
        pageUrl: "https://keybox.kowx712.cc/?id=79",
      },
    ],
  };
  globalThis.window.ksu.openTakrPicker = (url, cb) => {
    assert.equal(url, "https://keybox.kowx712.cc/?id=84");
    setTimeout(() => globalThis.window[cb]("https://keybox.kowx712.cc/api/download/tok84", ""), 1);
  };
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    let out = "{}";
    if (cmd.includes("/takr/candidates")) out = JSON.stringify(mockCandidates);
    else if (cmd.includes("/takr/install")) {
      installedUrl = "https://keybox.kowx712.cc/api/download/tok84";
      out = JSON.stringify({
        ok: true,
        name: "keybox.xml",
        inspection: { provisioningVerifiedBootState: "green", keys: [{ googleSigned: true, revoked: false }] },
      });
    } else if (cmd.includes("/takr/import-download")) {
      importedCalled = true;
      out = JSON.stringify({
        ok: true,
        name: "keybox.xml",
        sourceFile: "Browser/Keybox (1).xml",
        scannedCount: 3,
        usableCount: 1,
        inspection: { provisioningVerifiedBootState: "green", keys: [{ googleSigned: true, revoked: false }] },
      });
    } else if (cmd.includes("admin.token")) out = "tok";
    setTimeout(() => globalThis.window[cb](0, out, ""), 1);
  };
  const { openTakrSheet } = await import("../js/views/takr-sheet.js");
  let updateCount = 0;
  const sheet = openTakrSheet({}, { onUpdated: () => { updateCount++; } });
  await new Promise((r) => setTimeout(r, 30));
  const modalRoot = document.getElementById("modal-root");
  assert.ok(findEl(modalRoot, (el) => el.textContent === "TAKR #84"), "top RKP green candidate should render");
  const installBtn = findEl(modalRoot, (el) => el.textContent === "下载并安装");
  assert.ok(installBtn, "download & install button should render");
  await clickEl(installBtn);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(installedUrl, "https://keybox.kowx712.cc/api/download/tok84");
  assert.equal(updateCount, 1);

  const importBtn = findEl(modalRoot, (el) => el.textContent === "从下载目录一键导入");
  assert.ok(importBtn, "local import button should render");
  await clickEl(importBtn);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(importedCalled, true);
  assert.equal(updateCount, 2);
  assert.ok(findEl(modalRoot, (el) => String(el.textContent || "").includes("Browser/Keybox (1).xml")), "relative subfolder path should render");
  assert.ok(findEl(modalRoot, (el) => String(el.textContent || "").includes("共校验 3 个候选")), "scan stats should render");
  sheet.close();
  globalThis.window.ksu.exec = originalExec;
  if (originalPicker === undefined) delete globalThis.window.ksu.openTakrPicker;
  else globalThis.window.ksu.openTakrPicker = originalPicker;
});

test("openOnboardingSheet walks steps and applies recommended config with rescan", async () => {
  const sampleConfig = emptyConfig();
  const samplePackages = {
    ok: true,
    apps: [
      { uid: 10010, userId: 0, packages: ["com.google.android.gms"], label: "GMS", system: true },
      { uid: 10020, userId: 0, packages: ["io.github.vvb2060.keyattestation"], label: "KeyAttestation", system: false },
    ],
  };
  const { El, byId } = makeDomEnv(samplePackages, sampleConfig);
  byId.set("toast", new El("div"));
  byId.set("modal-root", new El("div"));
  const originalExec = globalThis.window.ksu.exec;
  let rescans = 0;
  let savedCfg = null;
  globalThis.window.ksu.exec = (cmd, _opt, cb) => {
    if (cmd.includes("/rescan")) {
      rescans++;
      setTimeout(() => globalThis.window[cb](0, JSON.stringify({ ok: true }), ""), 1);
      return;
    }
    if (cmd.includes("*.xml")) {
      setTimeout(() => globalThis.window[cb](0, "", ""), 1);
      return;
    }
    originalExec(cmd, _opt, cb);
  };
  const ctx = {
    loadConfig: async () => ({ ok: true, config: JSON.parse(JSON.stringify(sampleConfig)) }),
    saveConfig: async (cfg) => { savedCfg = cfg; return { ok: true }; },
  };
  const { openOnboardingSheet } = await import("../js/views/onboarding-sheet.js");
  let applied = false;
  const sheet = openOnboardingSheet(ctx, { onApplied: () => { applied = true; } });
  await new Promise((r) => setTimeout(r, 30));
  const modalRoot = document.getElementById("modal-root");
  const nextBtn = findEl(modalRoot, (el) => el.textContent === "下一步");
  assert.ok(nextBtn, "step 1 next button should render");
  await clickEl(nextBtn);
  const nextBtn2 = findEl(modalRoot, (el) => el.textContent === "下一步");
  assert.ok(nextBtn2, "step 2 next button should render");
  await clickEl(nextBtn2);
  const applyBtn = findEl(modalRoot, (el) => el.textContent === "一键应用并生效");
  assert.ok(applyBtn, "step 3 apply button should render");
  await clickEl(applyBtn);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(savedCfg, "recommended config should be saved");
  assert.equal(savedCfg.profiles.default.mode, "patch");
  assert.equal(savedCfg.strongBox.forceBroken, true);
  assert.ok(savedCfg.profiles.default.apps.includes("com.google.android.gms"));
  assert.equal(rescans, 1);
  assert.equal(applied, true);
  sheet.close();
  globalThis.window.ksu.exec = originalExec;
});
