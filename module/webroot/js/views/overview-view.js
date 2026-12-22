// Overview view: daemon health, metrics, quick start checklist, quick actions, harvest overrides.
import { t } from "../i18n.js";
import { h, toast } from "../ui.js";
import { getStatus } from "../data/status.js";
import { keyAdmin } from "../data/keyadmin.js";
import * as configIO from "../data/config-io.js";
import * as overridesIO from "../data/overrides-io.js";
import { validateConfig } from "../domain/validate.js";

export function createOverviewView(mount, ctx) {
  let status = null;
  let cfg = null;
  let keyboxes = [];
  let overrides = {};
  let busy = false;

  async function load() {
    const [st, c, kbs, ov] = await Promise.all([
      getStatus(),
      configIO.load(),
      configIO.listKeyboxes(),
      overridesIO.load(),
    ]);
    status = st;
    cfg = c;
    keyboxes = kbs;
    overrides = ov.ok ? ov.overrides : {};
    ctx.onHealth?.(st);
    render();
  }

  function render() {
    mount.innerHTML = "";
    const st = status || { reachable: false, hook: "unknown", api: "", hookActive: false };
    const profiles = cfg && cfg.ok ? Object.values(cfg.config.profiles) : [];
    const appCount = profiles.reduce((acc, p) => acc + (Array.isArray(p.apps) ? p.apps.length : 0), 0);
    const defaultKeybox = profiles[0]?.keybox || keyboxes[0] || "—";
    const validCfg = cfg && cfg.ok ? validateConfig(cfg.config) : { ok: false };

    const step1Done = keyboxes.length > 0;
    const step2Done = cfg && cfg.ok && profiles.length > 0 && validCfg.ok;
    const step3Done = !!(st.reachable && st.hookActive);

    const hero = h(
      "section",
      { class: "hero-card" },
      h(
        "div",
        { class: "hero-top" },
        h(
          "div",
          {},
          h("h1", { class: "hero-title", text: t("overview.hero_title") }),
          h("p", { class: "hero-desc", text: t("overview.hero_desc") }),
        ),
        h("span", {
          class: "badge " + (st.reachable ? "badge-ok" : "badge-danger"),
          text: st.reachable ? t("common.running") : t("common.unreachable"),
        }),
      ),
      h(
        "div",
        { class: "btn-row" },
        h("button", {
          class: "btn btn-primary",
          type: "button",
          disabled: busy,
          text: t("overview.btn_rescan"),
          onClick: async () => {
            busy = true;
            try {
              const r = await keyAdmin("rescan");
              toast(t("overview.btn_rescan") + " ✓ (" + (r?.uids ?? "ok") + ")");
              await load();
            } catch (e) {
              toast(String(e.message || e));
            } finally {
              busy = false;
            }
          },
        }),
        h("button", {
          class: "btn",
          type: "button",
          disabled: busy,
          text: t("overview.btn_report"),
          onClick: async () => {
            busy = true;
            try {
              const r = await keyAdmin("report", { dir: "/sdcard/Download", name: "teesim-report.zip" });
              toast((r && r.path) ? "Saved: " + r.path : t("common.ok"));
            } catch (e) {
              toast(String(e.message || e));
            } finally {
              busy = false;
            }
          },
        }),
        h("button", {
          class: "btn",
          type: "button",
          disabled: busy,
          text: t("overview.btn_clear_usage"),
          onClick: async () => {
            busy = true;
            try {
              const r = await keyAdmin("usageClear");
              toast(t("overview.btn_clear_usage") + " (" + (r?.cleared ?? 0) + ")");
            } catch (e) {
              toast(String(e.message || e));
            } finally {
              busy = false;
            }
          },
        }),
      ),
    );

    const metrics = h(
      "div",
      { class: "metrics-grid" },
      h("div", { class: "metric-card" },
        h("span", { class: "metric-label", text: t("overview.metric_profiles") }),
        h("span", { class: "metric-value", text: String(profiles.length) }),
        h("span", { class: "metric-sub", text: cfg?.ok ? (validCfg.ok ? "valid" : "invalid") : "none" }),
      ),
      h("div", { class: "metric-card" },
        h("span", { class: "metric-label", text: t("overview.metric_apps") }),
        h("span", { class: "metric-value", text: String(appCount) }),
        h("span", { class: "metric-sub", text: "apps[]" }),
      ),
      h("div", { class: "metric-card" },
        h("span", { class: "metric-label", text: t("overview.metric_keybox") }),
        h("span", { class: "metric-value", text: String(keyboxes.length) }),
        h("span", { class: "metric-sub", text: defaultKeybox }),
      ),
      h("div", { class: "metric-card" },
        h("span", { class: "metric-label", text: t("overview.metric_hook") }),
        h("span", { class: "metric-value", text: st.hookActive ? t("common.ok") : t("common.unknown") }),
        h("span", { class: "metric-sub", text: st.hook || "unknown" }),
      ),
    );

    const guide = h(
      "section",
      { class: "card" },
      h("div", { class: "section-title", text: t("overview.guide_title") }),
      h("div", { class: "section-sub", text: t("overview.guide_sub") }),
      h("div", { class: "divider" }),
      h(
        "div",
        { class: "step-list" },
        stepRow(1, step1Done, t("overview.step1")),
        stepRow(2, step2Done, t("overview.step2")),
        stepRow(3, step3Done, t("overview.step3")),
      ),
    );

    // Overrides editor
    const patchSys = h("input", {
      class: "input",
      placeholder: "2026-12-05 / harvested / system_property",
      value: overrides.systemPatchLevel || overrides.securityPatchLevel || "",
    });
    const patchVendor = h("input", {
      class: "input",
      placeholder: "2026-12-05",
      value: overrides.vendorPatchLevel || "",
    });
    const patchBoot = h("input", {
      class: "input",
      placeholder: "2026-12-05",
      value: overrides.bootPatchLevel || "",
    });
    const vbHash = h("input", {
      class: "input mono",
      placeholder: "64-hex sha256",
      value: overrides.verifiedBootHash || "",
    });

    const overridesCard = h(
      "section",
      { class: "card" },
      h("div", { class: "section-title", text: t("overview.overrides_title") }),
      h("div", { class: "section-sub", text: t("overview.overrides_sub") }),
      h("div", { class: "divider" }),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.patch_system") }),
        patchSys,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.patch_vendor") }),
        patchVendor,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.patch_boot") }),
        patchBoot,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.vb_hash") }),
        vbHash,
      ),
      h(
        "div",
        { class: "btn-row" },
        h("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("overview.overrides_save"),
          onClick: async () => {
            const next = { ...overrides };
            if (patchSys.value.trim()) next.systemPatchLevel = patchSys.value.trim(); else delete next.systemPatchLevel;
            if (patchVendor.value.trim()) next.vendorPatchLevel = patchVendor.value.trim(); else delete next.vendorPatchLevel;
            if (patchBoot.value.trim()) next.bootPatchLevel = patchBoot.value.trim(); else delete next.bootPatchLevel;
            if (vbHash.value.trim()) next.verifiedBootHash = vbHash.value.trim(); else delete next.verifiedBootHash;
            const res = await overridesIO.save(next);
            if (res.ok) {
              overrides = next;
              toast(t("overview.overrides_saved"));
            } else {
              toast(res.error || "Save failed");
            }
          },
        }),
      ),
    );

    mount.append(hero, metrics, guide, overridesCard);
  }

  function stepRow(num, done, label) {
    return h(
      "div",
      { class: "step-row" + (done ? " done" : "") },
      h("span", { class: "step-num", text: done ? "✓" : String(num) }),
      h("span", { text: label }),
    );
  }

  return { load, render };
}
