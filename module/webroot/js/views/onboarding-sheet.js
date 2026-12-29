// 3-step beginner setup wizard and one-click recommended config sheet.
import { t } from "../i18n.js";
import { h, toast, openSheet, toggleSwitch } from "../ui.js";
import * as keyboxIO from "../data/keybox-io.js";
import { keyAdmin } from "../data/keyadmin.js";
import { validateConfig } from "../domain/validate.js";
import {
  GOOGLE_CORE_PACKAGES,
  INTEGRITY_CHECKER_PACKAGES,
  computeSetupStatus,
  buildRecommendedConfig,
} from "../domain/setup.js";

const ONBOARDING_DONE_KEY = "teesim_onboarding_done";

export function openOnboardingSheet(ctx, opts = {}) {
  let step = 1;
  let config = null;
  let keyboxes = [];
  let keyboxInfo = null;
  let installedApps = [];
  let includeGoogle = true;
  let includeCheckers = true;
  let enableAutoInclude = false;
  let enableStrongBoxFallback = true;
  let enableTimingModel = true;
  let applying = false;

  const body = h("div", { class: "onboarding-body" });
  const footerHost = h("div", { style: "display:flex;gap:8px;justify-content:flex-end;width:100%" });

  const sheet = openSheet({
    title: t("guide.wizard_title"),
    body,
    footer: footerHost,
  });

  async function refreshState() {
    const [cfgRes, kbs, pkgRes] = await Promise.all([
      ctx.loadConfig().catch(() => null),
      keyboxIO.listKeyboxes().catch(() => []),
      keyAdmin("packages").catch(() => ({ apps: [] })),
    ]);
    config = cfgRes && cfgRes.ok ? cfgRes.config : config;
    keyboxes = Array.isArray(kbs) ? kbs : [];
    installedApps = Array.isArray(pkgRes?.apps) ? pkgRes.apps : [];
    const activeKb = (config?.profiles?.default || Object.values(config?.profiles || {})[0])?.keybox || keyboxes[0];
    if (activeKb && keyboxes.includes(activeKb)) {
      keyboxInfo = await keyAdmin("keyboxInspect", { name: activeKb }).catch(() => null);
    } else {
      keyboxInfo = null;
    }
    render();
  }

  function matchedCount(list) {
    if (!installedApps.length) return list.length;
    const set = new Set();
    for (const row of installedApps) {
      for (const pkg of (row?.packages || [])) set.add(pkg);
    }
    return list.filter((p) => set.has(p)).length;
  }

  async function applyRecommended() {
    if (applying) return;
    applying = true;
    render();
    try {
      const { config: nextConfig, changesSummary } = buildRecommendedConfig(config, installedApps, {
        includeGoogle,
        includeCheckers,
        enableAutoInclude,
        enableStrongBoxFallback,
        enableTimingModel,
        keyboxes,
      });
      const check = validateConfig(nextConfig);
      if (!check.ok) {
        toast(t("apps.save_failed", { error: check.errors[0]?.msg || "Invalid config" }));
        return;
      }
      const saved = await ctx.saveConfig(nextConfig);
      if (!saved || !saved.ok) {
        toast(t("apps.save_failed", { error: saved?.error || "Save failed" }));
        return;
      }
      try {
        await keyAdmin("rescan");
      } catch (_) {
        // non-fatal; config is already saved
      }
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(ONBOARDING_DONE_KEY, "1");
      } catch (_) {}
      toast(t("guide.applied_toast", { n: changesSummary.totalApps }));
      sheet.close();
      if (opts.onApplied) await opts.onApplied(changesSummary);
    } catch (e) {
      toast(t("apps.save_failed", { error: e && e.message ? e.message : String(e) }));
    } finally {
      applying = false;
      render();
    }
  }

  function renderStepBar() {
    const labels = [
      [1, t("guide.step_keybox")],
      [2, t("guide.step_apps")],
      [3, t("guide.step_policy")],
    ];
    return h("div", { class: "step-bar" },
      ...labels.map(([num, label]) =>
        h("button", {
          class: "step-pill" + (step === num ? " active" : step > num ? " done" : ""),
          type: "button",
          text: `${num}. ${label}`,
          onClick: () => { step = num; render(); },
        }),
      ),
    );
  }

  function renderStep1() {
    const setup = computeSetupStatus({ status: { hookActive: true }, config, keyboxes, keyboxInfo });
    const stateMap = {
      ok: ["badge-ok", t("guide.kb_state_ok")],
      checking: ["badge-accent", t("common.checking")],
      missing: ["badge-danger", t("guide.kb_state_missing")],
      revoked: ["badge-danger", t("guide.kb_state_revoked")],
      rkp_warn: ["badge-warn", t("guide.kb_state_rkp_warn", { state: setup.vbState || "non-green" })],
      unverified: ["badge-warn", t("guide.kb_state_unverified")],
    };
    const [badgeCls, badgeTxt] = stateMap[setup.keyboxState] || stateMap.missing;

    return h("div", { class: "guide-step" },
      h("div", { class: "hero-row" },
        h("div", { class: "section-title", text: t("guide.s1_title") }),
        h("span", { class: "badge " + badgeCls, text: badgeTxt }),
      ),
      h("p", { class: "setting-desc", style: "margin:8px 0 12px", text: t("guide.s1_desc") }),
      h("div", { style: "display:flex;flex-direction:column;gap:8px" },
        h("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("guide.s1_fetch_takr"),
          onClick: () => {
            if (ctx.openTakrSheet) {
              ctx.openTakrSheet({ onUpdated: () => refreshState() });
            }
          },
        }),
        h("button", {
          class: "btn",
          type: "button",
          text: t("guide.s1_import_local"),
          onClick: () => {
            sheet.close();
            if (ctx.openKeyboxImport) ctx.openKeyboxImport();
          },
        }),
      ),
    );
  }

  function renderStep2() {
    const gCount = matchedCount(GOOGLE_CORE_PACKAGES);
    const cCount = matchedCount(INTEGRITY_CHECKER_PACKAGES);
    return h("div", { class: "guide-step" },
      h("div", { class: "section-title", text: t("guide.s2_title") }),
      h("p", { class: "setting-desc", style: "margin:6px 0 10px", text: t("guide.s2_desc") }),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("guide.preset_google", { n: gCount }) }),
          h("div", { class: "setting-desc", text: GOOGLE_CORE_PACKAGES.join(", ") }),
        ),
        toggleSwitch(includeGoogle, (v) => { includeGoogle = v; render(); }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("guide.preset_checkers", { n: cCount }) }),
          h("div", { class: "setting-desc", text: t("guide.preset_checkers_desc") }),
        ),
        toggleSwitch(includeCheckers, (v) => { includeCheckers = v; render(); }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("apps.auto_include") }),
          h("div", { class: "setting-desc", text: t("apps.auto_include_desc") }),
        ),
        toggleSwitch(enableAutoInclude, (v) => { enableAutoInclude = v; render(); }),
      ),
    );
  }

  function renderStep3() {
    const preview = buildRecommendedConfig(config, installedApps, {
      includeGoogle,
      includeCheckers,
      enableAutoInclude,
      enableStrongBoxFallback,
      enableTimingModel,
      keyboxes,
    });
    const sum = preview.changesSummary;
    return h("div", { class: "guide-step" },
      h("div", { class: "section-title", text: t("guide.s3_title") }),
      h("p", { class: "setting-desc", style: "margin:6px 0 10px", text: t("guide.s3_desc") }),
      h("div", { class: "kv-grid" },
        h("div", { class: "kv-box" },
          h("div", { class: "kv-k", text: "Mode" }),
          h("div", { class: "kv-v", text: sum.mode }),
        ),
        h("div", { class: "kv-box" },
          h("div", { class: "kv-k", text: "Keybox" }),
          h("div", { class: "kv-v", text: sum.keybox }),
        ),
        h("div", { class: "kv-box" },
          h("div", { class: "kv-k", text: t("guide.s3_apps_label") }),
          h("div", { class: "kv-v", text: `${sum.totalApps} (+${sum.addedCount})` }),
        ),
        h("div", { class: "kv-box" },
          h("div", { class: "kv-k", text: "PatchLevel" }),
          h("div", { class: "kv-v", text: "system_property" }),
        ),
      ),
      h("div", { class: "setting-row", style: "margin-top:8px" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.strongbox_broken") }),
          h("div", { class: "setting-desc", text: t("settings.strongbox_broken_desc") }),
        ),
        toggleSwitch(enableStrongBoxFallback, (v) => { enableStrongBoxFallback = v; render(); }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.timing_model") }),
          h("div", { class: "setting-desc", text: t("settings.timing_model_desc") }),
        ),
        toggleSwitch(enableTimingModel, (v) => { enableTimingModel = v; render(); }),
      ),
    );
  }

  function render() {
    body.innerHTML = "";
    body.appendChild(renderStepBar());
    if (step === 1) body.appendChild(renderStep1());
    else if (step === 2) body.appendChild(renderStep2());
    else body.appendChild(renderStep3());

    footerHost.innerHTML = "";
    footerHost.append(
      step > 1
        ? h("button", {
            class: "btn",
            type: "button",
            disabled: applying,
            text: t("guide.prev"),
            onClick: () => { step--; render(); },
          })
        : h("button", {
            class: "btn",
            type: "button",
            disabled: applying,
            text: t("common.close"),
            onClick: () => sheet.close(),
          }),
      step < 3
        ? h("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("guide.next"),
            onClick: () => { step++; render(); },
          })
        : h("button", {
            class: "btn btn-primary",
            type: "button",
            disabled: applying,
            text: applying ? t("common.loading") : t("guide.apply_btn"),
            onClick: applyRecommended,
          }),
    );
  }

  render();
  refreshState();
  return sheet;
}
