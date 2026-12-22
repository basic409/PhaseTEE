// Disk <-> plain-object adapter for overrides.json.
import { OVERRIDES, readFile, writeFileAtomic, deleteFile } from "../bridge/shell.js";

export async function load() {
  const raw = await readFile(OVERRIDES);
  if (!raw || raw.trim() === "") return { ok: true, overrides: {} };
  let overrides;
  try {
    overrides = JSON.parse(raw);
  } catch (e) {
    return { ok: false, error: "overrides.json is not valid JSON: " + e.message };
  }
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) {
    return { ok: false, error: "overrides.json root must be a JSON object." };
  }
  return { ok: true, overrides };
}

export async function save(overrides) {
  const keys = Object.keys(overrides || {});
  if (keys.length === 0) return deleteFile(OVERRIDES);
  const text = JSON.stringify(overrides, null, 2) + "\n";
  return writeFileAtomic(OVERRIDES, text);
}
