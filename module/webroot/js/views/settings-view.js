// Settings view: Keybox management, RKP & mode, advanced options, logs, appearance.
import { t, getLang, setLang } from "../i18n.js";
import { h, toast, openSheet, confirmDialog, toggleSwitch } from "../ui.js";
import * as keyboxIO from "../data/keybox-io.js";
import * as overridesIO from "../data/overrides-io.js";
import { readRkpProps, deleteRkpProp, restoreRkpProp, setRkpProp } from "../data/rkp-io.js";
import { keyAdmin } from "../data/keyadmin.js";
import { emptyProfile, strongBoxOf, stealthOf } from "../domain/schema.js";

export function createSettingsView(mount, ctx) {
  let config = null;
  let keyboxes = [];
  let rkpRows = [];
  let inspecting = {};

  async function load() {
    const [cfgRes, kbs, rkp] = await Promise.all([
      ctx.loadConfig().catch(() => null),
      keyboxIO.listKeyboxes().catch(() => []),
      readRkpProps().catch(() => []),
    ]);
    if (cfgRes && cfgRes.ok) config = cfgRes.config;
    keyboxes = Array.isArray(kbs) ? kbs : [];
    rkpRows = Array.isArray(rkp) ? rkp : [];
    render();
  }

  function defaultProfile() {
    if (!config) return null;
    if (!config.profiles) config.profiles = {};
    if (!config.profiles.default) config.profiles.default = emptyProfile();
    return config.profiles.default;
  }

  function cloneConfig() {
    return config ? JSON.parse(JSON.stringify(config)) : null;
  }

  async function commitConfig(previousConfig) {
    try {
      const saved = await ctx.saveConfig(config);
      if (!saved || !saved.ok) {
        if (previousConfig) config = previousConfig;
        toast(t("settings.save_failed", { error: saved?.error || "Save failed" }));
        render();
        return false;
      }
      let rescanError = "";
      try {
        await keyAdmin("rescan");
      } catch (err) {
        rescanError = err && err.message ? err.message : String(err || "rescan failed");
      }
      if (rescanError) toast(t("settings.rescan_failed", { error: rescanError }));
      else toast(t("settings.saved"));
      render();
      return true;
    } catch (err) {
      if (previousConfig) config = previousConfig;
      toast(t("settings.save_failed", { error: err && err.message ? err.message : String(err || "Save failed") }));
      render();
      return false;
    }
  }

  function openImportSheet() {
    const nameInput = h("input", { class: "input mono", value: "keybox.xml" });
    const fileInput = h("input", { type: "file", accept: ".xml,text/xml,application/xml" });
    const xmlArea = h("textarea", { class: "textarea", placeholder: t("settings.keybox_import_placeholder") });

    fileInput.addEventListener("change", async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      xmlArea.value = await f.text();
      if (f.name) nameInput.value = f.name;
    });

    const sheet = openSheet({
      title: t("settings.keybox_import_title"),
      body: h("div", {},
        h("div", { class: "field" }, h("label", { class: "field-label", text: t("settings.keybox_import_file") }), fileInput),
        h("div", { class: "field" }, h("label", { class: "field-label", text: t("settings.keybox_import_name") }), nameInput),
        h("div", { class: "field" }, h("label", { class: "field-label", text: t("settings.keybox_import_xml") }), xmlArea),
      ),
      footer: [
        h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("common.save"),
          onClick: async () => {
            let res = await keyboxIO.importKeybox(nameInput.value, xmlArea.value, keyboxes, false);
            if (res.exists) {
              res = await keyboxIO.importKeybox(nameInput.value, xmlArea.value, keyboxes, true);
            }
            if (res.ok) {
              toast(t("settings.keybox_imported"));
              sheet.close();
              await load();
            } else {
              toast(res.error || "Import failed");
            }
          },
        }),
      ],
    });
  }

  async function inspectKeybox(name) {
    inspecting[name] = true;
    render();
    try {
      const res = await keyAdmin("keyboxInspect", { name });
      const keys = Array.isArray(res?.keys) ? res.keys : [];
      const first = keys[0] || {};
      const vbState = res?.provisioningVerifiedBootState || "";
      const vbWarn = vbState && vbState.toLowerCase() !== "green";
      const missingEntity = res?.provisioningIsRkp && !res?.provisioningHasEntity;
      const trustLabel = (r) => {
        switch (r) {
          case "google": return t("settings.keybox_trust_google");
          case "aosp": return t("settings.keybox_trust_aosp");
          case "knox": return t("settings.keybox_trust_knox");
          case "none": return t("settings.keybox_trust_none");
          default: return t("settings.keybox_trust_unknown");
        }
      };
      const body = h(
        "div",
        {},
        vbWarn ? h("div", { class: "banner banner-warn", text: t("settings.keybox_rkp_warn", { state: vbState }) }) : null,
        missingEntity ? h("div", { class: "banner banner-warn", text: t("settings.keybox_entity_missing") }) : null,
        h("div", { class: "kv-grid" },
          kv("Device ID", res?.deviceId || "—"),
          kv("Root Authority", trustLabel(first.rootAuthority)),
          kv("Chain Verified", first.chainVerified ? "✓" : "✗"),
          kv("Google Signed", first.googleSigned ? "✓" : "✗"),
          kv("Revoked", first.revoked ? t("settings.keybox_revoked") : t("settings.keybox_valid")),
          kv("Keys", String(keys.length)),
          ...(vbState ? [kv(t("settings.keybox_vb_state"), vbState)] : []),
        ),
      );
      openSheet({ title: `${t("settings.keybox_inspect_title")}: ${name}`, body });
    } catch (e) {
      toast(String(e.message || e));
    } finally {
      inspecting[name] = false;
      render();
    }
  }

  function kv(k, v) {
    return h("div", { class: "kv-box" },
      h("div", { class: "kv-k", text: k }),
      h("div", { class: "kv-v", text: String(v) }),
    );
  }

  function render() {
    mount.innerHTML = "";
    const p = defaultProfile();
    const activeKb = p?.keybox || "keybox.xml";

    // 1. Keybox management
    const kbList = h("div", { class: "list-stack" });
    if (keyboxes.length === 0) {
      kbList.appendChild(h("div", { class: "empty-state", text: t("settings.keybox_empty") }));
    }
    for (const name of keyboxes) {
      const isActive = name === activeKb;
      kbList.appendChild(h("div", { class: "app-row" },
        h("div", { class: "app-info" },
          h("div", { class: "app-name-row" },
            h("span", { class: "app-label mono", text: name }),
            isActive ? h("span", { class: "badge badge-ok", text: t("settings.keybox_active") }) : null,
          ),
        ),
        h("div", { style: "display:flex;gap:6px" },
          !isActive ? h("button", {
            class: "btn btn-sm",
            type: "button",
            text: t("settings.keybox_use"),
            onClick: async () => {
              if (!p) return;
              const previous = cloneConfig();
              p.keybox = name;
              await commitConfig(previous);
            },
          }) : null,
          h("button", {
            class: "btn btn-sm btn-primary",
            type: "button",
            disabled: !!inspecting[name],
            text: inspecting[name] ? t("settings.keybox_inspecting") : t("settings.keybox_inspect"),
            onClick: () => inspectKeybox(name),
          }),
          h("button", {
            class: "btn btn-sm btn-danger",
            type: "button",
            text: t("common.delete"),
            onClick: () => confirmDialog(t("common.delete"), t("settings.keybox_delete_confirm", { name }), async () => {
              const r = await keyboxIO.deleteKeybox(name);
              if (r.ok) await load(); else toast(r.error || "Delete failed");
            }),
          }),
        ),
      ));
    }

    const kbCard = h("section", { class: "card" },
      h("div", { class: "hero-row" },
        h("div", {},
          h("div", { class: "section-title", text: t("settings.keybox_title") }),
          h("div", { class: "section-sub", text: t("settings.keybox_sub") }),
        ),
        h("div", { class: "chips" },
          h("button", {
            class: "btn btn-sm btn-primary",
            type: "button",
            text: t("takr.fetch_btn"),
            onClick: () => ctx.openTakrSheet && ctx.openTakrSheet({ onUpdated: () => load() }),
          }),
          h("button", { class: "btn btn-sm", type: "button", text: t("settings.keybox_import"), onClick: openImportSheet }),
        ),
      ),
      h("div", { style: "margin-top:10px" }, kbList),
    );

    // 2. RKP & signing mode
    const rkpCard = h("section", { class: "card" },
      h("div", { class: "section-title", text: t("settings.rkp_title") }),
      h("div", { class: "section-sub", text: t("settings.rkp_sub") }),
      p ? h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("apps.mode") }),
          h("div", { class: "chips", style: "margin-top:6px" },
            ["patch", "generation"].map((m) => h("button", {
              class: "chip" + ((p.mode || "patch") === m ? " active" : ""),
              type: "button",
              text: m === "patch" ? t("apps.mode_patch") : t("apps.mode_generation"),
              onClick: async () => {
                const previous = cloneConfig();
                p.mode = m;
                await commitConfig(previous);
              },
            })),
          ),
        ),
      ) : null,
      p ? h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.apply_props") }),
          h("div", { class: "setting-desc", text: t("settings.apply_props_desc") }),
        ),
        toggleSwitch(!!p.applyProperties, async (v) => {
          const previous = cloneConfig();
          p.applyProperties = v;
          await commitConfig(previous);
        }),
      ) : null,
      ...rkpRows.map((row) => {
        if (row.kind === "toggle") {
          return h("div", { class: "setting-row" },
            h("div", { class: "setting-main" },
              h("div", { class: "setting-title mono", style: "font-size:12px", text: row.name }),
              h("div", { class: "setting-desc", text: row.value }),
            ),
            toggleSwitch(row.on, async (v) => { await setRkpProp(row.name, v); await load(); }),
          );
        }
        return h("div", { class: "setting-row" },
          h("div", { class: "setting-main" },
            h("div", { class: "setting-title mono", style: "font-size:12px", text: row.name }),
            h("div", { class: "setting-desc", text: `${row.kind === "deleted" ? t("settings.rkp_deleted") : t("settings.rkp_active")} · ${row.value || "unset"}` }),
          ),
          h("button", {
            class: "btn btn-sm " + (row.kind === "deleted" ? "btn-primary" : "btn-danger"),
            type: "button",
            text: row.kind === "deleted" ? t("settings.rkp_restore") : t("settings.rkp_delete"),
            onClick: async () => {
              if (row.kind === "deleted") await restoreRkpProp(row.name);
              else await deleteRkpProp(row.name);
              await load();
            },
          }),
        );
      }),
    );

    // 2.5 Stealth & StrongBox policy
    const sbPolicy = strongBoxOf(config);
    const stPolicy = stealthOf(config);
    const stealthCard = config ? h("section", { class: "card" },
      h("div", { class: "section-title", text: t("settings.stealth_title") }),
      h("div", { class: "section-sub", text: t("settings.stealth_sub") }),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.strongbox_broken") }),
          h("div", { class: "setting-desc", text: t("settings.strongbox_broken_desc") }),
        ),
        toggleSwitch(sbPolicy.forceBroken, async (v) => {
          const previous = cloneConfig();
          config.strongBox = { ...(config.strongBox && typeof config.strongBox === "object" && !Array.isArray(config.strongBox) ? config.strongBox : {}), forceBroken: v };
          await commitConfig(previous);
        }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.timing_model") }),
          h("div", { class: "setting-desc", text: t("settings.timing_model_desc") }),
        ),
        toggleSwitch(stPolicy.timingModel, async (v) => {
          const previous = cloneConfig();
          config.stealth = { ...(config.stealth && typeof config.stealth === "object" && !Array.isArray(config.stealth) ? config.stealth : {}), timingModel: v };
          await commitConfig(previous);
        }),
      ),
    ) : null;

    // 3. Advanced config (collapsible)
    const advFields = {};
    const makeField = (key, label, val, mono = false, extra = {}) => {
      const input = h("input", { class: "input" + (mono ? " mono" : ""), value: val ?? "", ...extra });
      advFields[key] = input;
      return h("div", { class: "field" }, h("label", { class: "field-label", text: label }), input);
    };
    const advCard = h("details", { class: "card adv-card" },
      h("summary", { class: "adv-summary" },
        h("div", {},
          h("div", { class: "section-title", text: t("settings.advanced_title") }),
          h("div", { class: "section-sub", text: t("settings.advanced_sub") }),
        ),
        h("span", { class: "adv-chevron", "aria-hidden": "true", text: "›" }),
      ),
      p ? h("div", { style: "margin-top:12px" },
        makeField("keyboxStrongBox", t("settings.keybox_strongbox"), p.keyboxStrongBox ?? "", true, {
          placeholder: t("settings.keybox_strongbox_placeholder"),
          disabled: sbPolicy.forceBroken,
        }),
        makeField("patchSystem", t("settings.patch_system"), p.patchLevel?.system ?? "system_property", true),
        makeField("patchVendor", t("settings.patch_vendor"), p.patchLevel?.vendor ?? "system_property", true),
        makeField("patchBoot", t("settings.patch_boot"), p.patchLevel?.boot ?? "system_property", true),
        makeField("brand", t("settings.brand"), p.brand ?? ""),
        makeField("device", t("settings.device"), p.device ?? ""),
        makeField("product", t("settings.product"), p.product ?? ""),
        makeField("manufacturer", t("settings.manufacturer"), p.manufacturer ?? ""),
        makeField("model", t("settings.model"), p.model ?? ""),
        makeField("serial", t("settings.serial"), p.serial ?? ""),
        makeField("verifiedBootHash", t("settings.vb_hash"), p.verifiedBootHash ?? "", true),
        makeField("osVersion", t("settings.os_version"), p.osVersion ?? "", true),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("settings.overrides_save"),
          onClick: async () => {
            const previous = cloneConfig();
            p.keyboxStrongBox = advFields.keyboxStrongBox.value.trim();
            p.patchLevel = {
              system: advFields.patchSystem.value.trim(),
              vendor: advFields.patchVendor.value.trim(),
              boot: advFields.patchBoot.value.trim(),
            };
            p.brand = advFields.brand.value.trim();
            p.device = advFields.device.value.trim();
            p.product = advFields.product.value.trim();
            p.manufacturer = advFields.manufacturer.value.trim();
            p.model = advFields.model.value.trim();
            p.serial = advFields.serial.value.trim();
            p.verifiedBootHash = advFields.verifiedBootHash.value.trim();
            p.osVersion = advFields.osVersion.value.trim();
            await commitConfig(previous);
          },
        }),
      ) : null,
    );

    // 4. Logs & Diagnostics
    const logsCard = h("section", { class: "card" },
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.logs_title") }),
        ),
        h("button", { class: "btn btn-sm", type: "button", text: t("settings.logs_open"), onClick: () => ctx.openLogsSheet() }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("settings.report_export") }),
        ),
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("settings.report_export"),
          onClick: async () => {
            try {
              await keyAdmin("report", { dir: "/storage/emulated/0/Download", name: `phasetee-report-${Date.now()}.txt` });
              toast(t("home.report_saved"));
            } catch (e) { toast(String(e.message || e)); }
          },
        }),
      ),
    );

    // 5. Appearance & Language
    const appearanceCard = h("section", { class: "card" },
      h("div", { class: "section-title", text: t("settings.appearance_title") }),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" }, h("div", { class: "setting-title", text: t("settings.theme") })),
        toggleSwitch(document.documentElement.dataset.theme === "dark", (dark) => {
          document.documentElement.dataset.theme = dark ? "dark" : "light";
          try { localStorage.setItem("teesim_theme", dark ? "dark" : "light"); } catch (_) {}
        }),
      ),
      h("div", { class: "setting-row" },
        h("div", { class: "setting-main" }, h("div", { class: "setting-title", text: t("settings.language") })),
        h("div", { class: "chips" },
          h("button", { class: "chip" + (getLang() === "zh-CN" ? " active" : ""), type: "button", text: "中文", onClick: () => { setLang("zh-CN"); render(); } }),
          h("button", { class: "chip" + (getLang() === "en" ? " active" : ""), type: "button", text: "EN", onClick: () => { setLang("en"); render(); } }),
        ),
      ),
      h("div", { class: "section-sub", style: "margin-top:8px", text: t("settings.about") }),
    );

    // 0. Quick onboarding / guided setup
    const guideCard = h("section", { class: "card" },
      h("div", { class: "setting-row", style: "padding:2px 0" },
        h("div", { class: "setting-main" },
          h("div", { class: "setting-title", text: t("guide.settings_title") }),
          h("div", { class: "setting-desc", text: t("guide.settings_desc") }),
        ),
        h("button", {
          class: "btn btn-sm btn-primary",
          type: "button",
          text: t("guide.open_wizard"),
          onClick: () => ctx.openOnboardingSheet && ctx.openOnboardingSheet({ onApplied: () => load() }),
        }),
      ),
    );

    mount.append(
      h("div", { class: "section-head" },
        h("div", {},
          h("h1", { class: "section-title", text: t("settings.title") }),
          h("p", { class: "section-sub", text: t("settings.sub") }),
        ),
      ),
      guideCard,
      kbCard,
      rkpCard,
      stealthCard,
      advCard,
      logsCard,
      appearanceCard,
    );
  }

  return { load, render };
}
