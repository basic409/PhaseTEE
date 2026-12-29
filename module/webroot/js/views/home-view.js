// Home view: live status hero, active Keybox summary, metrics, and quick actions.
import { t } from "../i18n.js";
import { h, toast } from "../ui.js";
import * as keyboxIO from "../data/keybox-io.js";
import * as overridesIO from "../data/overrides-io.js";
import { keyAdmin } from "../data/keyadmin.js";
import { computeSetupStatus } from "../domain/setup.js";
import { DIR, writeFileAtomic } from "../bridge/shell.js";

const ICON_SHIELD = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 4v5c0 4.5-2.8 8.2-7 9-4.2-.8-7-4.5-7-9V7l7-4z"/><path d="M9 12l2 2 4-4"/></svg>`;
const ICON_REFRESH = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`;
const ICON_KEY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L20 3"/><path d="M16 7l3 3"/></svg>`;
const ICON_LOGS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`;
const ICON_REPORT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>`;
const ICON_DOWNLOAD = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;

export function createHomeView(mount, ctx) {
  let status = { daemonRunning: false, hookActive: false, hook: "unknown", version: "" };
  let config = null;
  let keyboxes = [];
  let keyCount = 0;
  let keyboxInfo = null;
  let inspectedKeybox = null;
  let inspectingKeybox = null;
  let loadSeq = 0;
  let inspectSeq = 0;

  async function load(force = false) {
    const seq = ++loadSeq;
    if (mount.children.length === 0) {
      mount.append(h("div", { class: "card empty-state", text: t("common.loading") }));
    }
    const [st, cfgRes, kbs] = await Promise.all([
      ctx.refreshStatus().catch(() => null),
      ctx.loadConfig().catch(() => null),
      keyboxIO.listKeyboxes().catch(() => []),
    ]);
    if (seq !== loadSeq) return;
    status = st || status;
    config = cfgRes && cfgRes.ok ? cfgRes.config : config;
    keyboxes = Array.isArray(kbs) ? kbs : [];
    const kbName = activeKeyboxName();
    if (kbName !== inspectedKeybox) keyboxInfo = null;
    render();

    // Secondary probes run without blocking initial render, so a slow Keystore2 DB scan or
    // keybox inspection (e.g. offline CRL lookup on older daemons) never leaves Home blank.
    keyAdmin("keysDb")
      .then((db) => {
        if (seq !== loadSeq) return;
        const nextCount = Array.isArray(db?.keys) ? db.keys.length : 0;
        if (nextCount !== keyCount) {
          keyCount = nextCount;
          render();
        }
      })
      .catch(() => {});

    if (kbName && kbName !== "—" && (force || (kbName !== inspectedKeybox && kbName !== inspectingKeybox))) {
      const myInspect = ++inspectSeq;
      inspectingKeybox = kbName;
      keyAdmin("keyboxInspect", { name: kbName })
        .then((info) => {
          if (myInspect !== inspectSeq) return;
          inspectingKeybox = null;
          if (!info || activeKeyboxName() !== kbName) return;
          inspectedKeybox = kbName;
          keyboxInfo = info;
          render();
        })
        .catch(() => {
          if (myInspect === inspectSeq) inspectingKeybox = null;
        });
    }
  }

  function activeKeyboxName() {
    const p = config?.profiles?.default || Object.values(config?.profiles || {})[0];
    return p?.keybox || (keyboxes[0] || "—");
  }

  function render() {
    mount.innerHTML = "";
    const profiles = config?.profiles || {};
    const defaultP = profiles.default || Object.values(profiles)[0] || {};
    const appCount = Object.values(profiles).reduce(
      (sum, p) => sum + (Array.isArray(p?.apps) ? p.apps.length : 0),
      0,
    );
    const kbName = activeKeyboxName();
    const vbState = keyboxInfo?.provisioningVerifiedBootState || "";
    const vbWarn = vbState && vbState.toLowerCase() !== "green";
    const setup = computeSetupStatus({ status, config, keyboxes, keyboxInfo });
    const kbCheck = setup.checks.find((c) => c.id === "keybox");
    const setupLabelMap = {
      hook: t("guide.check_hook"),
      keybox: t("guide.check_keybox"),
      apps: t("guide.check_apps"),
      policy: t("guide.check_policy"),
    };

    const setupCard = !setup.allReady ? h(
      "section",
      { class: "card setup-card" },
      h(
        "div",
        { class: "hero-row" },
        h(
          "div",
          {},
          h("div", { class: "section-title", text: t("guide.card_title") }),
          h("div", { class: "section-sub", text: t("guide.card_sub", { done: setup.doneCount, total: setup.totalCount }) }),
        ),
        h("span", { class: "badge badge-warn mono", text: `${setup.doneCount}/${setup.totalCount}` }),
      ),
      h(
        "div",
        { class: "setup-list" },
        ...setup.checks.map((c) => h(
          "div",
          { class: "setup-item" + (c.ok ? " ok" : "") },
          h("span", { class: "setup-dot" }),
          h("span", { class: "setup-label", text: setupLabelMap[c.id] || c.id }),
          h("span", { class: "badge " + (c.ok ? "badge-ok" : "badge-warn"), text: c.ok ? t("common.ok") : t("guide.pending") }),
        )),
      ),
      h(
        "div",
        { class: "chips", style: "margin-top:12px" },
        h("button", {
          class: "btn btn-sm btn-primary",
          type: "button",
          text: t("guide.open_wizard"),
          onClick: () => ctx.openOnboardingSheet && ctx.openOnboardingSheet({ onApplied: () => load(true) }),
        }),
        (!kbCheck || !kbCheck.ok) ? h("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("takr.open_online_short"),
          onClick: () => ctx.openTakrSheet && ctx.openTakrSheet({ onUpdated: () => load(true) }),
        }) : null,
      ),
    ) : null;

    const hero = h(
      "section",
      { class: "card hero" },
      h(
        "div",
        { class: "hero-row" },
        h(
          "div",
          {},
          h("h1", { class: "hero-title", text: t("home.title") }),
          h("p", { class: "hero-sub", text: t("home.sub") }),
        ),
        h("span", {
          class: "badge " + (status.hookActive ? "badge-ok" : "badge-danger"),
          text: status.hookActive ? `Hook · ${status.hook}` : t("common.unreachable"),
        }),
      ),
      h(
        "div",
        { class: "metrics-grid" },
        h("button", {
          class: "metric-box clickable",
          type: "button",
          onClick: () => ctx.openApps(),
        },
          h("span", { class: "metric-val", text: String(appCount) }),
          h("span", { class: "metric-lbl", text: t("home.metric_apps") }),
        ),
        h("button", {
          class: "metric-box clickable",
          type: "button",
          onClick: () => ctx.openKeysSheet(),
        },
          h("span", { class: "metric-val", text: String(keyCount) }),
          h("span", { class: "metric-lbl", text: t("home.metric_keys") }),
        ),
        h("div", { class: "metric-box" },
          h("span", { class: "metric-val", text: String(Object.keys(profiles).length) }),
          h("span", { class: "metric-lbl", text: t("home.metric_profiles") }),
        ),
      ),
    );

    const kbCard = h(
      "section",
      { class: "card" },
      h(
        "div",
        { class: "hero-row" },
        h(
          "div",
          {},
          h("div", { class: "section-title", text: t("home.keybox_title") }),
          h("div", { class: "section-sub", text: t("home.keybox_sub") }),
        ),
        h("span", { class: "badge badge-accent mono", text: kbName }),
      ),
      h(
        "div",
        { class: "kv-grid" },
        kv("Mode", defaultP.mode || "patch"),
        kv("PatchLevel", `${defaultP.patchLevel?.vendor || "system_property"}`),
      ),
        h("div", { class: "chips", style: "margin-top:12px" },
        h("button", {
          class: "btn btn-sm btn-primary",
          type: "button",
          text: t("takr.update_online"),
          onClick: () => ctx.openTakrSheet && ctx.openTakrSheet({ onUpdated: () => load(true) }),
        }),
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("home.verify_keybox"),
          onClick: () => ctx.openKeyboxInspect(kbName),
        }),
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("home.change_keybox"),
          onClick: () => ctx.openKeyboxImport(),
        }),
      ),
      (setup.keyboxState === "ok" && keyboxInfo) ? h("div", { class: "banner banner-ok", text: t("takr.kb_healthy_banner") }) : null,
      vbWarn ? h("div", { class: "banner banner-warn", text: t("settings.keybox_rkp_warn", { state: vbState }) }) : null,
    );

    const quick = h(
      "section",
      { class: "card" },
      h("div", { class: "section-title", text: t("home.quick_title") }),
      h(
        "div",
        { class: "actions-grid", style: "margin-top:12px" },
        actionTile(ICON_SHIELD, t("guide.act_wizard"), t("guide.act_wizard_desc"), () => ctx.openOnboardingSheet && ctx.openOnboardingSheet({ onApplied: () => load(true) })),
        actionTile(ICON_DOWNLOAD, t("takr.act_update"), t("takr.act_update_desc"), () => ctx.openTakrSheet && ctx.openTakrSheet({ onUpdated: () => load(true) })),
        actionTile(ICON_REFRESH, t("home.act_rescan"), t("home.act_rescan_desc"), async () => {
          try {
            const r = await keyAdmin("rescan");
            toast(`${t("home.rescanned")} (${r?.uids ?? 0} UIDs)`);
            await load(true);
          } catch (e) {
            toast(String(e.message || e));
          }
        }),
        actionTile(ICON_KEY, t("home.act_keys"), t("home.act_keys_desc"), () => ctx.openKeysSheet()),
        actionTile(ICON_LOGS, t("home.act_logs"), t("home.act_logs_desc"), () => ctx.openLogsSheet()),
        actionTile(ICON_REPORT, t("home.act_report"), t("home.act_report_desc"), async () => {
          try {
            const dir = "/storage/emulated/0/Download";
            const name = `phasetee-report-${Date.now()}.txt`;
            await keyAdmin("report", { dir, name });
            toast(t("home.report_saved"));
          } catch (e) {
            toast(String(e.message || e));
          }
        }),
      ),
    );

    if (setupCard) mount.append(hero, setupCard, kbCard, quick);
    else mount.append(hero, kbCard, quick);
  }

  function kv(k, v) {
    return h("div", { class: "kv-box" },
      h("div", { class: "kv-k", text: k }),
      h("div", { class: "kv-v", text: String(v) }),
    );
  }

  function actionTile(iconSvg, name, desc, onClick) {
    const ico = h("span", { class: "action-ico" });
    ico.innerHTML = iconSvg;
    return h(
      "button",
      { class: "action-tile", type: "button", onClick },
      ico,
      h("span", { class: "action-text" },
        h("span", { class: "action-name", text: name }),
        h("span", { class: "action-desc", text: desc }),
      ),
    );
  }

  return { load, render };
}
