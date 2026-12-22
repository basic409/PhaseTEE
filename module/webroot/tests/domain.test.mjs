import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MESSAGES, t, setLang, getLang } from "../js/i18n.js";
import { emptyConfig, emptyProfile, entryToken, splitEntry, APP_ENTRY_RE } from "../js/domain/schema.js";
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
    addEventListener() {}
    remove() {}
    querySelector() { return new El("div"); }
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
        setTimeout(() => globalThis.window[cb](0, out, ""), 1);
      },
    },
  };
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
