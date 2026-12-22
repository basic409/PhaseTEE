import test from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, t, setLang, getLang } from "../js/i18n.js";
import { emptyConfig, emptyProfile, entryToken, splitEntry, APP_ENTRY_RE } from "../js/domain/schema.js";
import { validateConfig, validateProfile } from "../js/domain/validate.js";
import { safeName } from "../js/data/keybox-io.js";

test("i18n dictionary parity between zh-CN and en", () => {
  const zh = Object.keys(MESSAGES["zh-CN"]).sort();
  const en = Object.keys(MESSAGES["en"]).sort();
  assert.deepEqual(en, zh);
  assert.equal(t("nav.overview"), "总览");
  setLang("en");
  assert.equal(getLang(), "en");
  assert.equal(t("nav.overview"), "Overview");
  setLang("zh-CN");
});

test("schema and config validation", () => {
  const cfg = emptyConfig();
  assert.equal(validateConfig(cfg).ok, true);

  const p = emptyProfile();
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
