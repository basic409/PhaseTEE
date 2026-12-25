// Single source of truth for PhaseTEE config.json v1 profile shape.
import { setPath } from "./path.js";

export const VERSION = 1;

export const PKG_RE = /^[A-Za-z0-9_.]+$/;
export const PKG_USER_RE = /^[A-Za-z0-9_.]+@\d+$/;
export const UID_RE = /^uid:\d+$/;
export const APP_ENTRY_RE = /^([A-Za-z0-9_.]+(@\d+)?|uid:\d+)$/;
export const PROFILE_RE = /^[A-Za-z0-9_-]{1,32}$/;
export const KEYBOX_RE = /^[A-Za-z0-9._-]+\.xml$/;
export const PATCH_RE = /^(today|no|harvested|system_property|(\d{4}|YYYY)-(0[1-9]|1[0-2]|MM)(-(0[1-9]|[12]\d|3[01]|DD))?)$/;
export const OSVER_RE = /^(harvested|system_property|\d+(\.\d+){0,2})$/;
export const MODE_RE = /^(patch|generation)$/;
export const HASH_RE = /^[0-9a-fA-F]{64}$/;

export function splitEntry(entry) {
  const s = String(entry == null ? "" : entry);
  const at = s.indexOf("@");
  if (at < 0) return { pkg: s, userId: 0 };
  const digits = s.slice(at + 1);
  if (!digits || !/^\d+$/.test(digits)) return { pkg: s, userId: 0 };
  return { pkg: s.slice(0, at), userId: Number(digits) };
}

export function entryToken(pkg, userId) {
  return userId ? pkg + "@" + userId : pkg;
}

export const FIELDS = [
  { key: "keybox", path: ["keybox"], label: "Keybox", group: "attestation", type: "keybox", re: KEYBOX_RE, required: true, default: "keybox.xml" },
  { key: "keyboxStrongBox", path: ["keyboxStrongBox"], label: "StrongBox Keybox", group: "attestation", type: "keybox", re: KEYBOX_RE, required: false, default: "" },
  { key: "mode", path: ["mode"], label: "Operation mode", group: "attestation", type: "segment", options: ["patch", "generation"], required: true, default: "patch", re: MODE_RE },
  { key: "applyProperties", path: ["applyProperties"], label: "Apply to system properties", group: "attestation", type: "toggle", required: false, default: false, exclusive: "write the device's system properties" },
  { key: "patchSystem", path: ["patchLevel", "system"], label: "System patch", group: "levels", type: "patch", re: PATCH_RE, required: false, default: "system_property" },
  { key: "patchVendor", path: ["patchLevel", "vendor"], label: "Vendor patch", group: "levels", type: "patch", re: PATCH_RE, required: false, default: "system_property" },
  { key: "patchBoot", path: ["patchLevel", "boot"], label: "Boot patch", group: "levels", type: "patch", re: PATCH_RE, required: false, default: "system_property" },
  { key: "brand", path: ["brand"], label: "Brand", group: "identity", type: "text", required: false, default: "" },
  { key: "device", path: ["device"], label: "Device", group: "identity", type: "text", required: false, default: "" },
  { key: "product", path: ["product"], label: "Product", group: "identity", type: "text", required: false, default: "" },
  { key: "manufacturer", path: ["manufacturer"], label: "Manufacturer", group: "identity", type: "text", required: false, default: "" },
  { key: "model", path: ["model"], label: "Model", group: "identity", type: "text", required: false, default: "" },
  { key: "serial", path: ["serial"], label: "Serial", group: "identity", type: "text", required: false, default: "" },
  { key: "imei", path: ["imei"], label: "IMEI", group: "identity", type: "text", required: false, default: "" },
  { key: "meid", path: ["meid"], label: "MEID", group: "identity", type: "text", required: false, default: "" },
  { key: "imei2", path: ["imei2"], label: "IMEI2", group: "identity", type: "text", required: false, default: "" },
  { key: "osVersion", path: ["osVersion"], label: "OS version", group: "identity", type: "patch", re: OSVER_RE, required: false, default: "" },
  { key: "verifiedBootHash", path: ["verifiedBootHash"], label: "Verified boot hash", group: "identity", type: "text", re: HASH_RE, required: false, default: "" },
  { key: "apps", path: ["apps"], label: "Apps", labelHidden: true, group: "apps", type: "scope", re: APP_ENTRY_RE, required: false, default: [] },
  { key: "autoIncludeNewApps", path: ["autoIncludeNewApps"], label: "Auto-include new apps", group: "apps", type: "toggle", required: false, default: false, exclusive: "auto-include new apps" },
];

const cloneDefault = (v) => (Array.isArray(v) ? v.slice() : v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v);

export function emptyProfile() {
  const p = {};
  for (const f of FIELDS) setPath(p, f.path, cloneDefault(f.default));
  return p;
}

export function strongBoxOf(config) {
  const sb = config && config.strongBox;
  const forceBroken = !!(sb && typeof sb === "object" && !Array.isArray(sb) && sb.forceBroken === true);
  return { forceBroken };
}

export function stealthOf(config) {
  const st = config && config.stealth;
  const timingModel = !(st && typeof st === "object" && !Array.isArray(st) && st.timingModel === false);
  return { timingModel };
}

export function emptyConfig() {
  return {
    version: VERSION,
    strongBox: { forceBroken: false },
    stealth: { timingModel: true },
    profiles: {},
  };
}
