// Disk <-> plain-object adapter for config.json.
import { CONFIG, DIR, readFile, writeFileAtomic, listXml } from "../bridge/shell.js";

export async function load() {
  const raw = await readFile(CONFIG);
  if (!raw || raw.trim() === "") {
    return { ok: false, missing: true, error: "No config.json found.", raw: raw || "" };
  }
  let config;
  try {
    config = JSON.parse(raw);
  } catch (e) {
    return { ok: false, missing: false, error: "config.json is not valid JSON: " + e.message, raw };
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return { ok: false, missing: false, error: "config.json root must be an object.", raw };
  }
  if (config.version !== 1) {
    return { ok: false, missing: false, error: "Unsupported config version (expected 1).", raw };
  }
  if (!config.profiles || typeof config.profiles !== "object" || Array.isArray(config.profiles)) {
    return { ok: false, missing: false, error: "config.json missing profiles object.", raw };
  }
  return { ok: true, config };
}

export async function save(config) {
  const text = JSON.stringify(config, null, 2) + "\n";
  return writeFileAtomic(CONFIG, text);
}

export async function listKeyboxes() {
  return listXml(DIR);
}
