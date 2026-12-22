// Profiles view: list profiles, seed default config, edit/create profile with visual App Scope Picker.
import { t } from "../i18n.js";
import { h, toast, openSheet, confirmDialog, toggleSwitch } from "../ui.js";
import * as configIO from "../data/config-io.js";
import { keyAdmin } from "../data/keyadmin.js";
import { emptyConfig, emptyProfile, PROFILE_RE, PATCH_RE, OSVER_RE, HASH_RE, entryToken } from "../domain/schema.js";
import { validateConfig } from "../domain/validate.js";

export function createProfilesView(mount, ctx) {
  let cfgState = null; // { ok, config?, missing?, raw?, error? }
  let keyboxes = [];
  let packages = [];
  let packagesLoaded = false;
  let packagesLoading = false;

  async function load() {
    const [c, kbs] = await Promise.all([configIO.load(), configIO.listKeyboxes()]);
    cfgState = c;
    keyboxes = kbs;
    render();
  }

  function ensurePackagesLoaded(onLoaded, force = false) {
    if (force) packagesLoaded = false;
    if (packagesLoaded) {
      if (onLoaded) onLoaded();
      return;
    }
    packagesLoaded = true;
    packagesLoading = true;
    keyAdmin("packages").then((r) => {
      packages = Array.isArray(r?.apps) ? r.apps : [];
    }).catch(() => { packages = []; }).finally(() => {
      packagesLoading = false;
      if (onLoaded) onLoaded();
    });
  }

  function render() {
    mount.innerHTML = "";
    const header = h(
      "div",
      { class: "section-head" },
      h("div", {},
        h("h1", { class: "section-title", text: t("profiles.title") }),
        h("p", { class: "section-sub", text: t("profiles.sub") }),
      ),
      h("button", {
        class: "btn btn-primary btn-sm",
        type: "button",
        text: t("profiles.new"),
        onClick: () => openEditor(null),
      }),
    );
    mount.appendChild(header);

    if (!cfgState || !cfgState.ok) {
      const missing = cfgState && cfgState.missing;
      mount.appendChild(
        h(
          "section",
          { class: "card" },
          h("div", { class: "item-title", text: missing ? t("profiles.seed") : t("profiles.corrupt") }),
          h("p", { class: "section-sub", text: missing ? t("profiles.seed_desc") : (cfgState?.error || "") }),
          missing
            ? h(
                "div",
                { class: "btn-row" },
                h("button", {
                  class: "btn btn-primary",
                  type: "button",
                  text: t("profiles.seed"),
                  onClick: async () => {
                    const seeded = emptyConfig();
                    seeded.profiles.default = emptyProfile();
                    seeded.profiles.default.keybox = keyboxes[0] || "keybox.xml";
                    const res = await configIO.save(seeded);
                    if (res.ok) {
                      toast(t("profiles.seeded"));
                      await load();
                    } else {
                      toast(res.error || "Save failed");
                    }
                  },
                }),
              )
            : null,
        ),
      );
      return;
    }

    const profiles = cfgState.config.profiles || {};
    const names = Object.keys(profiles);
    if (names.length === 0) {
      mount.appendChild(h("div", { class: "card empty-state", text: t("profiles.empty") }));
      return;
    }

    const stack = h("div", { class: "list-stack" });
    for (const name of names) {
      const p = profiles[name] || {};
      const appCount = Array.isArray(p.apps) ? p.apps.length : 0;
      stack.appendChild(
        h(
          "div",
          { class: "item-card" },
          h(
            "div",
            { class: "item-head" },
            h("span", { class: "item-title", text: name }),
            h("span", {
              class: "badge " + (p.mode === "generation" ? "badge-accent" : "badge-ok"),
              text: p.mode === "generation" ? t("profiles.mode_generation") : t("profiles.mode_patch"),
            }),
          ),
          h("div", { class: "item-meta", text: `${p.keybox || "keybox.xml"} · ${t("profiles.apps_count", { n: appCount })}` }),
          h(
            "div",
            { class: "btn-row" },
            h("button", {
              class: "btn btn-sm btn-primary",
              type: "button",
              text: t("common.edit"),
              onClick: () => openEditor(name),
            }),
            h("button", {
              class: "btn btn-sm btn-danger",
              type: "button",
              text: t("common.delete"),
              onClick: () => {
                confirmDialog(t("common.delete"), `Delete profile "${name}"?`, async () => {
                  delete cfgState.config.profiles[name];
                  const res = await configIO.save(cfgState.config);
                  if (res.ok) {
                    toast(t("profiles.deleted"));
                    await load();
                  } else {
                    toast(res.error || "Save failed");
                  }
                });
              },
            }),
          ),
        ),
      );
    }
    mount.appendChild(stack);
  }

  function openEditor(existingName) {
    const isNew = !existingName;
    const draft = existingName ? JSON.parse(JSON.stringify(cfgState.config.profiles[existingName])) : emptyProfile();
    if (!draft.keybox) draft.keybox = keyboxes[0] || "keybox.xml";
    if (!Array.isArray(draft.apps)) draft.apps = [];

    const nameInput = h("input", {
      class: "input",
      value: existingName || "",
      placeholder: "my-profile",
      disabled: !isNew,
    });

    const keyboxSelect = h("select", { class: "select" });
    const kbOpts = [...new Set([draft.keybox, ...keyboxes, "keybox.xml"].filter(Boolean))];
    for (const kb of kbOpts) {
      const opt = h("option", { value: kb, text: kb });
      if (kb === draft.keybox) opt.selected = true;
      keyboxSelect.appendChild(opt);
    }

    // Mode segment
    const segWrap = h("div", { class: "segment" });
    const modeDesc = h("div", { class: "field-help" });
    const updateModeUI = () => {
      segWrap.innerHTML = "";
      for (const [val, label] of [["patch", t("profiles.mode_patch")], ["generation", t("profiles.mode_generation")]]) {
        segWrap.appendChild(h("button", {
          class: "seg-btn" + (draft.mode === val ? " active" : ""),
          type: "button",
          text: label,
          onClick: () => { draft.mode = val; updateModeUI(); },
        }));
      }
      modeDesc.textContent = draft.mode === "generation" ? t("profiles.mode_generation_desc") : t("profiles.mode_patch_desc");
    };
    updateModeUI();

    // Target apps picker
    const appsCountBadge = h("span", { class: "badge badge-accent", text: t("profiles.apps_count", { n: draft.apps.length }) });
    const selectedChips = h("div", { class: "chips" });
    const searchInput = h("input", {
      class: "input",
      placeholder: t("profiles.apps_search"),
      onInput: () => renderAppList(),
    });
    let filterMode = "all";
    const filterBar = h("div", { class: "chips" });
    const appListBox = h("div", { class: "app-picker-list" });

    const refreshSelectedChips = () => {
      appsCountBadge.textContent = t("profiles.apps_count", { n: draft.apps.length });
      selectedChips.innerHTML = "";
      for (const entry of draft.apps) {
        selectedChips.appendChild(h(
          "button",
          {
            class: "chip active",
            type: "button",
            text: entry + " ×",
            onClick: () => {
              draft.apps = draft.apps.filter((x) => x !== entry);
              refreshSelectedChips();
              renderAppList();
            },
          },
        ));
      }
    };

    const renderAppList = () => {
      filterBar.innerHTML = "";
      const filters = [
        ["all", t("profiles.filter_all")],
        ["user", t("profiles.filter_user")],
        ["system", t("profiles.filter_system")],
        ["selected", t("profiles.filter_selected")],
      ];
      for (const [id, label] of filters) {
        filterBar.appendChild(h("button", {
          class: "chip" + (filterMode === id ? " active" : ""),
          type: "button",
          text: label,
          onClick: () => { filterMode = id; renderAppList(); },
        }));
      }
      filterBar.appendChild(h("button", {
        class: "chip",
        type: "button",
        text: t("common.refresh"),
        onClick: () => ensurePackagesLoaded(renderAppList, true),
      }));

      appListBox.innerHTML = "";
      const q = searchInput.value.trim().toLowerCase();
      if (packages.length === 0) {
        appListBox.appendChild(h("div", {
          class: "empty-state",
          text: packagesLoading ? t("common.loading") : t("profiles.no_apps_loaded"),
        }));
        return;
      }
      const selectedSet = new Set(draft.apps);
      const filtered = packages.filter((a) => {
        if (filterMode === "user" && a.system) return false;
        if (filterMode === "system" && !a.system) return false;
        const pkgs = Array.isArray(a.packages) ? a.packages : [a.package];
        const token = entryToken(pkgs[0] || "", a.userId || 0);
        if (filterMode === "selected" && !selectedSet.has(token)) return false;
        if (!q) return true;
        return (a.label || "").toLowerCase().includes(q) ||
          pkgs.some((p) => p.toLowerCase().includes(q)) ||
          String(a.uid || "").includes(q);
      }).slice(0, 120);

      for (const app of filtered) {
        const pkgs = Array.isArray(app.packages) && app.packages.length ? app.packages : [app.package];
        const token = entryToken(pkgs[0] || "", app.userId || 0);
        const isSel = selectedSet.has(token);
        appListBox.appendChild(h(
          "div",
          {
            class: "app-row" + (isSel ? " selected" : ""),
            onClick: () => {
              if (selectedSet.has(token)) {
                draft.apps = draft.apps.filter((x) => x !== token);
                selectedSet.delete(token);
              } else {
                draft.apps.push(token);
                selectedSet.add(token);
              }
              refreshSelectedChips();
              renderAppList();
            },
          },
          h("div", { class: "app-icon", text: (app.label || token).slice(0, 1).toUpperCase() }),
          h("div", { class: "app-info" },
            h("div", { class: "app-name", text: app.label || token }),
            h("div", { class: "app-pkg", text: `${token} · uid ${app.uid ?? "-"}` }),
          ),
          h("div", { class: "app-check", text: "✓" }),
        ));
      }
    };

    const manualInput = h("input", {
      class: "input mono",
      placeholder: t("profiles.manual_placeholder"),
    });
    const addManualBtn = h("button", {
      class: "btn btn-sm",
      type: "button",
      text: t("common.add"),
      onClick: () => {
        const val = manualInput.value.trim();
        if (!val) return;
        if (!draft.apps.includes(val)) draft.apps.push(val);
        manualInput.value = "";
        refreshSelectedChips();
        renderAppList();
      },
    });

    // Optional identity & patch fields
    const makeField = (label, pathGetter, pathSetter, placeholder = "") => {
      const input = h("input", { class: "input", placeholder, value: pathGetter() || "" });
      input.addEventListener("input", () => pathSetter(input.value.trim()));
      return h("div", { class: "field" }, h("label", { class: "field-label", text: label }), input);
    };

    const pSys = makeField(t("profiles.patch_system"), () => draft.patchLevel?.system, (v) => { draft.patchLevel = { ...(draft.patchLevel || {}), system: v }; }, "2026-12-05 / harvested");
    const pVen = makeField(t("profiles.patch_vendor"), () => draft.patchLevel?.vendor, (v) => { draft.patchLevel = { ...(draft.patchLevel || {}), vendor: v }; }, "2026-12-05");
    const pBoot = makeField(t("profiles.patch_boot"), () => draft.patchLevel?.boot, (v) => { draft.patchLevel = { ...(draft.patchLevel || {}), boot: v }; }, "2026-12-05");
    const fBrand = makeField(t("profiles.brand"), () => draft.brand, (v) => { draft.brand = v; });
    const fDevice = makeField(t("profiles.device"), () => draft.device, (v) => { draft.device = v; });
    const fProduct = makeField(t("profiles.product"), () => draft.product, (v) => { draft.product = v; });
    const fManu = makeField(t("profiles.manufacturer"), () => draft.manufacturer, (v) => { draft.manufacturer = v; });
    const fModel = makeField(t("profiles.model"), () => draft.model, (v) => { draft.model = v; });
    const fSerial = makeField(t("profiles.serial"), () => draft.serial, (v) => { draft.serial = v; });
    const fImei = makeField(t("profiles.imei"), () => draft.imei, (v) => { draft.imei = v; });
    const fImei2 = makeField(t("profiles.imei2"), () => draft.imei2, (v) => { draft.imei2 = v; });
    const fMeid = makeField(t("profiles.meid"), () => draft.meid, (v) => { draft.meid = v; });
    const fOs = makeField(t("profiles.os_version"), () => draft.osVersion, (v) => { draft.osVersion = v; }, "16 / harvested");
    const fVb = makeField(t("profiles.vb_hash"), () => draft.verifiedBootHash, (v) => { draft.verifiedBootHash = v; }, "64 hex chars");

    const errBox = h("div", { class: "badge badge-danger", hidden: true });

    const body = h(
      "div",
      {},
      errBox,
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.name_label") }),
        nameInput,
        h("div", { class: "field-help", text: t("profiles.name_help") }),
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.keybox_label") }),
        keyboxSelect,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("profiles.mode_label") }),
        segWrap,
        modeDesc,
      ),
      h("div", { class: "toggle-row" },
        h("div", { class: "toggle-text" },
          h("div", { class: "toggle-title", text: t("profiles.toggle_auto_include") }),
          h("div", { class: "toggle-desc", text: t("profiles.toggle_auto_include_desc") }),
        ),
        toggleSwitch(!!draft.autoIncludeNewApps, (v) => { draft.autoIncludeNewApps = v; }),
      ),
      h("div", { class: "toggle-row" },
        h("div", { class: "toggle-text" },
          h("div", { class: "toggle-title", text: t("profiles.toggle_apply_props") }),
          h("div", { class: "toggle-desc", text: t("profiles.toggle_apply_props_desc") }),
        ),
        toggleSwitch(!!draft.applyProperties, (v) => { draft.applyProperties = v; }),
      ),
      h("div", { class: "divider" }),
      h("div", { class: "row-between" },
        h("div", { class: "field-label", text: t("profiles.target_apps") }),
        appsCountBadge,
      ),
      selectedChips,
      h("div", { class: "btn-row" }, manualInput, addManualBtn),
      filterBar,
      searchInput,
      appListBox,
      h("div", { class: "divider" }),
      h("details", {},
        h("summary", { class: "field-label", text: t("profiles.advanced_identity") }),
        h("div", { style: "margin-top:10px;display:flex;flex-direction:column;gap:10px" },
          pSys, pVen, pBoot,
          fBrand, fDevice, fProduct, fManu, fModel, fSerial,
          fImei, fImei2, fMeid, fOs, fVb,
        ),
      ),
    );

    const saveBtn = h("button", {
      class: "btn btn-primary",
      type: "button",
      text: t("common.save"),
      onClick: async () => {
        const name = (nameInput.value || "").trim();
        if (!PROFILE_RE.test(name)) {
          errBox.textContent = "Invalid profile name (1-32 letters/digits/-/_)";
          errBox.hidden = false;
          return;
        }
        if (draft.patchLevel?.system && !PATCH_RE.test(draft.patchLevel.system)) {
          errBox.textContent = "Invalid system patch level format";
          errBox.hidden = false;
          return;
        }
        if (draft.patchLevel?.vendor && !PATCH_RE.test(draft.patchLevel.vendor)) {
          errBox.textContent = "Invalid vendor patch level format";
          errBox.hidden = false;
          return;
        }
        if (draft.patchLevel?.boot && !PATCH_RE.test(draft.patchLevel.boot)) {
          errBox.textContent = "Invalid boot patch level format";
          errBox.hidden = false;
          return;
        }
        if (draft.osVersion && !OSVER_RE.test(draft.osVersion)) {
          errBox.textContent = "Invalid OS version format";
          errBox.hidden = false;
          return;
        }
        if (draft.verifiedBootHash && !HASH_RE.test(draft.verifiedBootHash)) {
          errBox.textContent = "Verified boot hash must be 64 hex characters";
          errBox.hidden = false;
          return;
        }
        draft.keybox = keyboxSelect.value;
        const nextCfg = {
          version: 1,
          profiles: { ...(cfgState.ok ? cfgState.config.profiles : {}), [name]: draft },
        };
        const check = validateConfig(nextCfg);
        if (!check.ok) {
          errBox.textContent = check.errors.map((e) => `[${e.profile || "config"}] ${e.msg}`).join("; ");
          errBox.hidden = false;
          return;
        }
        const res = await configIO.save(nextCfg);
        if (res.ok) {
          toast(t("profiles.saved"));
          sheet.close();
          await load();
        } else {
          errBox.textContent = res.error || "Save failed";
          errBox.hidden = false;
        }
      },
    });

    refreshSelectedChips();
    renderAppList();
    ensurePackagesLoaded(renderAppList);

    const sheet = openSheet({
      title: isNew ? t("profiles.new_title") : t("profiles.edit_title"),
      body,
      footer: [
        h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
        saveBtn,
      ],
    });
  }

  return { load, render };
}
