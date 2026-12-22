// Remote-key-provisioning knobs adapter.
import { getProp, setProp } from "../bridge/shell.js";
import { keyAdmin } from "./keyadmin.js";

export const RKP_PROPS = [
  { key: "teeRkpOnly", name: "remote_provisioning.tee.rkp_only", kind: "deletable" },
  { key: "strongboxRkpOnly", name: "remote_provisioning.strongbox.rkp_only", kind: "deletable" },
  { key: "enableRkpd", name: "persist.device_config.remote_key_provisioning_native.enable_rkpd", kind: "toggle" },
];

const isTrue = (v) => v === "true" || v === "1";

async function readDeleteIntents() {
  try {
    const r = await keyAdmin("rkpList");
    return (r && r.ok && r.deleted) || {};
  } catch (_) {
    return {};
  }
}

export async function readRkpProps() {
  const deleted = await readDeleteIntents();
  const rows = [];
  for (const p of RKP_PROPS) {
    if (p.kind === "toggle") {
      const value = await getProp(p.name);
      if (!value) continue;
      rows.push({ ...p, kind: "toggle", value, on: isTrue(value) });
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(deleted, p.name)) {
      rows.push({ ...p, kind: "deleted", value: deleted[p.name] || "" });
      continue;
    }
    const value = await getProp(p.name);
    if (!value) continue;
    rows.push({ ...p, kind: "active", value });
  }
  return rows;
}

export async function deleteRkpProp(name) {
  try {
    return await keyAdmin("rkpDelete", { name });
  } catch (e) {
    return { ok: false, error: e && e.message };
  }
}

export async function restoreRkpProp(name) {
  try {
    return await keyAdmin("rkpRestore", { name });
  } catch (e) {
    return { ok: false, error: e && e.message };
  }
}

export async function setRkpProp(name, on) {
  return setProp(name, on ? "true" : "false");
}
