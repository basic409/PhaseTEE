// Pure DOM-free config validators driven by schema.js.
import { FIELDS, KEYBOX_RE, APP_ENTRY_RE, PROFILE_RE, VERSION } from "./schema.js";
import { getPath } from "./path.js";

export function validateProfile(name, profile) {
  const errors = [];
  if (!PROFILE_RE.test(name)) {
    errors.push({ field: "__name", msg: "Name must be 1-32 chars: letters, digits, - or _." });
  }
  if (!profile || typeof profile !== "object") {
    errors.push({ field: "__name", msg: "Profile is not an object." });
    return errors;
  }
  for (const f of FIELDS) {
    const value = getPath(profile, f.path);
    if (f.type === "applist" || f.type === "scope") {
      const apps = Array.isArray(value) ? value : [];
      // An empty profile is a valid inactive profile. It claims no caller uid and
      // must not block saving other profiles in the same config.json.
      for (const entry of apps) {
        if (typeof entry !== "string" || !APP_ENTRY_RE.test(entry)) {
          errors.push({ field: f.key, msg: `Invalid app entry: ${entry}` });
        }
      }
      continue;
    }
    if (f.key === "keybox") {
      if (!value || !KEYBOX_RE.test(value)) {
        errors.push({ field: f.key, msg: "A keybox ending in .xml is required." });
      }
      continue;
    }
    if (f.key === "keyboxStrongBox") {
      if (value !== undefined && value !== "") {
        if (typeof value !== "string" || !KEYBOX_RE.test(value)) {
          errors.push({ field: f.key, msg: `Invalid StrongBox keybox: ${value}` });
        } else if (value === profile.keybox) {
          errors.push({ field: f.key, msg: "StrongBox keybox must differ from the primary keybox." });
        }
      }
      continue;
    }
    if (f.type === "toggle") continue;
    if (f.re && value !== undefined && value !== "" && !f.re.test(value)) {
      errors.push({ field: f.key, msg: `Invalid ${f.label.toLowerCase()}: ${value}` });
    }
    if (f.required && (value === undefined || value === "")) {
      errors.push({ field: f.key, msg: `${f.label} is required.` });
    }
  }
  const hash = profile.verifiedBootHash;
  if (typeof hash === "string" && /^0{64}$/.test(hash)) {
    errors.push({ field: "verifiedBootHash", msg: "All zeros verifiedBootHash is refused by daemon." });
  }
  return errors;
}

export function validateConfig(config) {
  const errors = [];
  if (!config || typeof config !== "object" || Array.isArray(config)) {
    return { ok: false, errors: [{ profile: null, field: null, msg: "Config must be an object." }] };
  }
  if (config.version !== VERSION) {
    errors.push({ profile: null, field: null, msg: `Unsupported version (expected ${VERSION}).` });
  }
  if (config.strongBox !== undefined && (!config.strongBox || typeof config.strongBox !== "object" || Array.isArray(config.strongBox))) {
    errors.push({ profile: null, field: "strongBox", msg: "strongBox must be an object." });
  }
  if (config.stealth !== undefined && (!config.stealth || typeof config.stealth !== "object" || Array.isArray(config.stealth))) {
    errors.push({ profile: null, field: "stealth", msg: "stealth must be an object." });
  }
  const profiles = config.profiles;
  if (!profiles || typeof profiles !== "object" || Array.isArray(profiles)) {
    errors.push({ profile: null, field: null, msg: "Config.profiles must be an object." });
    return { ok: errors.length === 0, errors };
  }
  for (const name of Object.keys(profiles)) {
    for (const e of validateProfile(name, profiles[name])) {
      errors.push({ profile: name, field: e.field, msg: e.msg });
    }
  }
  const owners = new Map();
  for (const name of Object.keys(profiles)) {
    const apps = Array.isArray(profiles[name] && profiles[name].apps) ? profiles[name].apps : [];
    for (const pkg of new Set(apps)) {
      if (!owners.has(pkg)) owners.set(pkg, []);
      owners.get(pkg).push(name);
    }
  }
  for (const [pkg, claimants] of owners) {
    if (claimants.length > 1) {
      for (const name of claimants) {
        errors.push({ profile: name, field: "apps", msg: `App entry ${pkg} is claimed by ${claimants.length} profiles.` });
      }
    }
  }
  for (const f of FIELDS) {
    if (!f.exclusive) continue;
    const claimants = Object.keys(profiles).filter(
      (name) => profiles[name] && getPath(profiles[name], f.path) === true,
    );
    if (claimants.length < 2) continue;
    for (const name of claimants) {
      errors.push({ profile: name, field: f.key, msg: `Only one profile may ${f.exclusive}.` });
    }
  }
  return { ok: errors.length === 0, errors };
}
