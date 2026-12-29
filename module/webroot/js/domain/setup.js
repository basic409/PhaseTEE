// Pure DOM-free setup readiness evaluation and one-click recommended config builder.
import { emptyConfig, emptyProfile, strongBoxOf, stealthOf } from "./schema.js";

export const GOOGLE_CORE_PACKAGES = [
  "com.google.android.gms",
  "com.google.android.gsf",
  "com.android.vending",
];

export const INTEGRITY_CHECKER_PACKAGES = [
  "io.github.vvb2060.keyattestation",
  "gr.nikolasspyr.integritycheck",
  "com.henrikherzig.playintegritychecker",
  "io.github.vvb2060.mahoshojo",
  "com.reveny.nativecheck",
  "icu.nullptr.nativetest",
];

export function computeSetupStatus({ status, config, keyboxes, keyboxInfo } = {}) {
  const hookOk = !!(status && status.hookActive);
  const profiles = (config && config.profiles && typeof config.profiles === "object") ? config.profiles : {};
  const defaultP = profiles.default || Object.values(profiles)[0] || {};
  const kbList = Array.isArray(keyboxes) ? keyboxes : [];
  const activeKb = defaultP.keybox || kbList[0] || "";
  const kbExists = !!(activeKb && kbList.includes(activeKb));

  const keys = Array.isArray(keyboxInfo?.keys) ? keyboxInfo.keys : [];
  const first = keys[0] || null;
  const vbState = String(keyboxInfo?.provisioningVerifiedBootState || "").trim();
  const vbLower = vbState.toLowerCase();

  let keyboxState = "missing";
  let keyboxOk = false;
  if (!kbExists) {
    keyboxState = "missing";
  } else if (!keyboxInfo) {
    keyboxState = "checking";
    keyboxOk = true;
  } else if (first && first.revoked) {
    keyboxState = "revoked";
  } else if (vbLower && vbLower !== "green") {
    keyboxState = "rkp_warn";
  } else if (first && (!first.chainVerified || !first.googleSigned)) {
    keyboxState = "unverified";
  } else {
    keyboxState = "ok";
    keyboxOk = true;
  }

  const totalSelectedApps = Object.values(profiles).reduce(
    (sum, p) => sum + (Array.isArray(p?.apps) ? p.apps.length : 0),
    0,
  );
  const anyAutoInclude = Object.values(profiles).some((p) => p && p.autoIncludeNewApps === true);
  const appsOk = totalSelectedApps > 0 || anyAutoInclude;

  const mode = defaultP.mode || "patch";
  const validMode = mode === "patch" || mode === "generation";
  const hasDedicatedSb = !!(defaultP.keyboxStrongBox && String(defaultP.keyboxStrongBox).trim());
  const sbPolicy = strongBoxOf(config);
  const policyOk = validMode && (hasDedicatedSb || sbPolicy.forceBroken === true);

  const checks = [
    { id: "hook", ok: hookOk },
    { id: "keybox", ok: keyboxOk, state: keyboxState, vbState },
    { id: "apps", ok: appsOk, count: totalSelectedApps, autoInclude: anyAutoInclude },
    { id: "policy", ok: policyOk, mode, hasDedicatedSb, forceBroken: sbPolicy.forceBroken },
  ];
  const doneCount = checks.filter((c) => c.ok).length;
  return {
    checks,
    doneCount,
    totalCount: checks.length,
    allReady: doneCount === checks.length,
    keyboxState,
    vbState,
  };
}

function collectInstalledPrimaryPackages(installedApps) {
  const set = new Set();
  if (!Array.isArray(installedApps)) return set;
  for (const row of installedApps) {
    if (!row || !Array.isArray(row.packages)) continue;
    for (const pkg of row.packages) {
      if (typeof pkg === "string" && pkg.trim()) set.add(pkg.trim());
    }
  }
  return set;
}

export function buildRecommendedConfig(currentConfig, installedApps = [], options = {}) {
  const includeGoogle = options.includeGoogle !== false;
  const includeCheckers = options.includeCheckers !== false;
  const enableAutoInclude = options.enableAutoInclude === true;
  const enableStrongBoxFallback = options.enableStrongBoxFallback !== false;
  const enableTimingModel = options.enableTimingModel !== false;
  const keyboxes = Array.isArray(options.keyboxes) ? options.keyboxes : [];

  const next = currentConfig && typeof currentConfig === "object"
    ? JSON.parse(JSON.stringify(currentConfig))
    : emptyConfig();
  next.version = 1;
  if (!next.profiles || typeof next.profiles !== "object" || Array.isArray(next.profiles)) {
    next.profiles = {};
  }
  if (!next.profiles.default || typeof next.profiles.default !== "object") {
    next.profiles.default = emptyProfile();
  }
  const def = next.profiles.default;
  if (!def.patchLevel || typeof def.patchLevel !== "object") {
    def.patchLevel = { system: "system_property", vendor: "system_property", boot: "system_property" };
  }
  if (!def.patchLevel.system) def.patchLevel.system = "system_property";
  if (!def.patchLevel.vendor) def.patchLevel.vendor = "system_property";
  if (!def.patchLevel.boot) def.patchLevel.boot = "system_property";

  def.mode = "patch";
  if (!def.keybox || (keyboxes.length > 0 && !keyboxes.includes(def.keybox))) {
    def.keybox = keyboxes[0] || def.keybox || "keybox.xml";
  }

  const claimedByOthers = new Set();
  let otherAutoInclude = false;
  for (const [name, prof] of Object.entries(next.profiles)) {
    if (name === "default" || !prof || typeof prof !== "object") continue;
    if (prof.autoIncludeNewApps === true) otherAutoInclude = true;
    if (Array.isArray(prof.apps)) {
      for (const entry of prof.apps) claimedByOthers.add(entry);
    }
  }

  const installedSet = collectInstalledPrimaryPackages(installedApps);
  const desired = [];
  if (includeGoogle) desired.push(...GOOGLE_CORE_PACKAGES);
  if (includeCheckers) desired.push(...INTEGRITY_CHECKER_PACKAGES);

  const candidates = installedSet.size > 0
    ? desired.filter((pkg) => installedSet.has(pkg))
    : (includeGoogle ? ["com.google.android.gms", "com.android.vending"] : [])
        .concat(includeCheckers ? ["io.github.vvb2060.keyattestation"] : []);

  const currentApps = Array.isArray(def.apps) ? def.apps.slice() : [];
  const currentSet = new Set(currentApps);
  const addedApps = [];
  for (const pkg of candidates) {
    if (currentSet.has(pkg) || claimedByOthers.has(pkg)) continue;
    currentApps.push(pkg);
    currentSet.add(pkg);
    addedApps.push(pkg);
  }
  def.apps = currentApps;

  let autoIncludeApplied = false;
  if (enableAutoInclude && !otherAutoInclude) {
    def.autoIncludeNewApps = true;
    autoIncludeApplied = true;
  } else if (!otherAutoInclude && options.enableAutoInclude === false) {
    def.autoIncludeNewApps = false;
  }

  const hasDedicatedSb = !!(def.keyboxStrongBox && String(def.keyboxStrongBox).trim());
  const sbBase = next.strongBox && typeof next.strongBox === "object" && !Array.isArray(next.strongBox)
    ? { ...next.strongBox }
    : {};
  let strongBoxFallbackApplied = false;
  if (!hasDedicatedSb && enableStrongBoxFallback) {
    sbBase.forceBroken = true;
    strongBoxFallbackApplied = true;
  } else if (sbBase.forceBroken === undefined) {
    sbBase.forceBroken = strongBoxOf(next).forceBroken;
  }
  next.strongBox = sbBase;

  const stBase = next.stealth && typeof next.stealth === "object" && !Array.isArray(next.stealth)
    ? { ...next.stealth }
    : {};
  stBase.timingModel = enableTimingModel ? true : stealthOf({ stealth: { timingModel: false } }).timingModel;
  next.stealth = stBase;

  const changesSummary = {
    mode: def.mode,
    keybox: def.keybox,
    addedCount: addedApps.length,
    totalApps: def.apps.length,
    autoIncludeApplied,
    strongBoxFallbackApplied,
    timingModel: stBase.timingModel,
  };

  return { config: next, addedApps, changesSummary };
}
