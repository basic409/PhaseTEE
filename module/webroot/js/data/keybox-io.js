// Disk <-> keybox XML file adapter.
import { DIR, writeFileAtomic, renameFile, deleteFile, listXml } from "../bridge/shell.js";
import { KEYBOX_RE } from "../domain/schema.js";

export function safeName(raw) {
  if (raw == null) return null;
  let name = String(raw).trim().split(/[/\\]/).pop();
  if (!name) return null;
  if (!name.endsWith(".xml")) name += ".xml";
  if (name.includes("..")) return null;
  if (!KEYBOX_RE.test(name)) return null;
  return name;
}

export async function listKeyboxes() {
  return listXml(DIR);
}

export async function importKeybox(name, xmlText, existing = [], overwrite = false) {
  const safe = safeName(name);
  if (!safe) return { ok: false, error: "Invalid keybox name. Use letters, digits, . _ - and .xml" };
  const text = xmlText == null ? "" : String(xmlText);
  if (!text.includes("<AndroidAttestation") && !text.includes("<Keybox")) {
    return { ok: false, error: "XML must contain <AndroidAttestation> or <Keybox>." };
  }
  if (!overwrite && existing.includes(safe)) {
    return { ok: false, exists: true, name: safe, error: `Keybox ${safe} already exists.` };
  }
  const r = await writeFileAtomic(DIR + "/" + safe, text);
  return r.ok ? { ok: true, name: safe } : { ok: false, error: r.error };
}

export async function renameKeybox(oldName, newName, existing = []) {
  const from = safeName(oldName);
  const to = safeName(newName);
  if (!from) return { ok: false, error: "Invalid current keybox name." };
  if (!to) return { ok: false, error: "Invalid new keybox name." };
  if (from === to) return { ok: true, name: to };
  if (existing.includes(to)) return { ok: false, error: `Keybox ${to} already exists.` };
  const r = await renameFile(DIR + "/" + from, DIR + "/" + to);
  return r.ok ? { ok: true, name: to } : { ok: false, error: r.error };
}

export async function deleteKeybox(name) {
  const safe = safeName(name);
  if (!safe) return { ok: false, error: "Invalid keybox name." };
  const r = await deleteFile(DIR + "/" + safe);
  return r.ok ? { ok: true, name: safe } : { ok: false, error: r.error };
}
