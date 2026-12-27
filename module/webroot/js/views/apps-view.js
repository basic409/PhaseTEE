// Apps picker view: first-class app selection with real app icons, search, filters, and dirty-save bar.
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin, iconDataUrl } from "../data/keyadmin.js";
import { emptyProfile, entryToken, APP_ENTRY_RE, PROFILE_RE } from "../domain/schema.js";
import { validateConfig } from "../domain/validate.js";

const iconCache = new Map();
let iconFallbackConcurrency = 0;
const iconFallbackQueue = [];

function enqueueIconFallback(pkg, userId, onUrl) {
  iconFallbackQueue.push({ pkg, userId, onUrl });
  drainIconFallback();
}

function drainIconFallback() {
  while (iconFallbackConcurrency < 4 && iconFallbackQueue.length > 0) {
    const job = iconFallbackQueue.shift();
    iconFallbackConcurrency++;
    iconDataUrl(job.pkg, job.userId)
      .then((url) => { if (url) onIconReady(job.pkg, url); })
      .catch(() => {})
      .finally(() => {
        iconFallbackConcurrency--;
        drainIconFallback();
      });
  }
}

function onIconReady(pkg, url) {
  iconCache.set(pkg, url);
  const imgs = document.querySelectorAll(`img[data-icon-pkg="${CSS.escape(pkg)}"]`);
  for (const img of imgs) {
    img.src = url;
    img.classList.add("loaded");
    img.parentElement?.classList.add("has-img");
  }
}

export function createAppsView(mount, ctx) {
  let config = null;
  let activeProfile = "default";
  let apps = [];
  let filter = "all";
  let query = "";
  let selected = new Set();
  // uids the daemon's last resolved snapshot reports as auto-included for the active profile
  // (Scope.autoUids). They are targeted without being written into apps[], so the picker shows
  // them as an "auto" state rather than as explicit selections.
  let autoUids = new Set();
  let scopeProfiles = [];
  let dirty = false;
  let saving = false;

  function applyScope(scopeRes) {
    scopeProfiles = Array.isArray(scopeRes?.profiles) ? scopeRes.profiles : [];
    syncAutoUids();
  }

  function syncAutoUids() {
    const p = scopeProfiles.find((x) => x && x.id === activeProfile);
    autoUids = new Set(Array.isArray(p?.autoUids) ? p.autoUids : []);
  }

  async function load() {
    if (apps.length === 0) {
      mount.innerHTML = "";
      mount.append(h("div", { class: "card empty-state", text: t("common.loading") }));
    }
    const cfgRes = await ctx.loadConfig();
    if (cfgRes && cfgRes.ok) {
      config = cfgRes.config;
    } else {
      config = { version: 1, profiles: { default: emptyProfile() } };
      config.profiles.default.apps = ["com.google.android.gms"];
      await ctx.saveConfig(config);
    }
    if (!config.profiles[activeProfile]) {
      activeProfile = config.profiles.default ? "default" : Object.keys(config.profiles)[0] || "default";
    }
    syncSelectedFromProfile();
    const [res, scopeRes] = await Promise.all([
      keyAdmin("packages").catch(() => ({ apps: [] })),
      keyAdmin("scope").catch(() => null),
    ]);
    apps = Array.isArray(res?.apps) ? res.apps : [];
    applyScope(scopeRes);
    dirty = false;
    render();
  }

  function syncSelectedFromProfile() {
    const p = config?.profiles?.[activeProfile];
    selected = new Set(Array.isArray(p?.apps) ? p.apps : []);
    dirty = false;
  }

  function render() {
    mount.innerHTML = "";
    const profileNames = Object.keys(config?.profiles || {});
    const profile = config?.profiles?.[activeProfile] || {};

    // Sticky toolbar
    const strip = h("div", { class: "profile-strip" });
    for (const name of profileNames) {
      strip.appendChild(h("button", {
        class: "pill-btn" + (name === activeProfile ? " active" : ""),
        type: "button",
        text: name,
        onClick: () => {
          if (dirty && !confirm(t("apps.discard") + "?")) return;
          activeProfile = name;
          syncSelectedFromProfile();
          syncAutoUids();
          render();
        },
      }));
    }
    strip.appendChild(h("button", {
      class: "pill-btn",
      type: "button",
      text: "+ " + t("apps.new_profile"),
      onClick: () => promptNewProfile(profile),
    }));
    strip.appendChild(h("button", {
      class: "pill-btn",
      type: "button",
      text: "⚙ " + (profile.mode === "generation" ? t("apps.mode_generation") : t("apps.mode_patch")),
      onClick: () => promptProfileSettings(profile),
    }));

    const searchInput = h("input", {
      class: "input",
      type: "search",
      placeholder: t("apps.search"),
      value: query,
      onInput: () => { query = searchInput.value; renderList(); },
    });

    const filterChips = h("div", { class: "chips-scroll" });
    const defs = [
      ["all", t("apps.filter_all")],
      ["selected", t("apps.filter_selected", { n: selected.size })],
      ["user", t("apps.filter_user")],
      ["system", t("apps.filter_system")],
    ];
    for (const [id, label] of defs) {
      filterChips.appendChild(h("button", {
        class: "chip" + (filter === id ? " active" : ""),
        type: "button",
        text: label,
        onClick: () => { filter = id; render(); },
      }));
    }

    const autoToggle = h("button", {
      class: "switch" + (profile.autoIncludeNewApps ? " on" : ""),
      type: "button",
      role: "switch",
      "aria-checked": profile.autoIncludeNewApps ? "true" : "false",
      title: t("apps.auto_include"),
      onClick: () => {
        profile.autoIncludeNewApps = !profile.autoIncludeNewApps;
        dirty = true;
        autoToggle.classList.toggle("on", !!profile.autoIncludeNewApps);
        autoToggle.setAttribute("aria-checked", profile.autoIncludeNewApps ? "true" : "false");
        updateSaveBar();
      },
    });

    const toolbar = h(
      "div",
      { class: "picker-toolbar" },
      strip,
      h("div", { class: "search-row" },
        searchInput,
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: "+",
          title: t("apps.manual_add"),
          onClick: promptManualAdd,
        }),
      ),
        h("div", { class: "chips-row" },
          filterChips,
          h("div", { class: "chips-actions" },
            h("button", {
              class: "btn btn-sm select-all-btn",
              type: "button",
              text: t("apps.select_all_visible"),
              onClick: selectVisible,
            }),
            h("div", { class: "auto-include-control" },
              h("span", { class: "auto-include-label muted", text: t("apps.auto_include") }),
              autoToggle,
            ),
          ),
        ),
    );

    const listHost = h("div", { class: "app-list" });
    const saveBar = h("div", { class: "save-bar", hidden: true });

    function updateSaveBar() {
      saveBar.hidden = !dirty;
      saveBar.innerHTML = "";
      saveBar.append(
        h("span", { class: "mono", style: "font-size:12px", text: t("apps.dirty_n", { n: selected.size }) }),
        h("div", { class: "save-bar-actions" },
          h("button", {
            class: "btn btn-sm btn-ghost",
            type: "button",
            text: t("apps.discard"),
            disabled: saving,
            onClick: () => { if (saving) return; syncSelectedFromProfile(); render(); },
          }),
          h("button", {
            class: "btn btn-sm btn-primary",
            type: "button",
            text: saving ? t("common.loading") : t("apps.save_apply"),
            disabled: saving,
            onClick: saveAndApply,
          }),
        ),
      );
    }

    function tokensForRow(app) {
      const pkgs = Array.isArray(app?.packages) ? app.packages : [];
      return [...new Set(pkgs.filter(Boolean).map((pkg) => entryToken(pkg, app?.userId || 0)))];
    }

    function isRowSelected(app) {
      const tokens = tokensForRow(app);
      return tokens.length > 0 && tokens.every((tk) => selected.has(tk));
    }

    function filteredRows() {
      const q = query.trim().toLowerCase();
      return apps.filter((a) => {
        const pkgs = Array.isArray(a.packages) ? a.packages : [];
        const tokens = tokensForRow(a);
        if (filter === "selected" && !tokens.some((tk) => selected.has(tk)) && !autoUids.has(a.uid)) return false;
        if (filter === "user" && a.system) return false;
        if (filter === "system" && !a.system) return false;
        if (!q) return true;
        const hay = [a.label, ...pkgs, String(a.uid || "")].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    function rowTokens(rows) {
      const tokens = new Set();
      for (const app of rows) {
        for (const tk of tokensForRow(app)) tokens.add(tk);
      }
      return [...tokens];
    }

    function renderList() {
      listHost.innerHTML = "";
      const rows = filteredRows();
      const visibleTokens = rowTokens(rows);
      const allVisibleSelected = visibleTokens.length > 0 && visibleTokens.every((tk) => selected.has(tk));
      const selectAllBtn = toolbar.querySelector(".select-all-btn");
      if (selectAllBtn) selectAllBtn.textContent = t(allVisibleSelected ? "apps.clear_visible" : "apps.select_all_visible");

      if (rows.length === 0) {
        listHost.appendChild(h("div", { class: "card empty-state", text: t("apps.empty") }));
        return;
      }

      const rankOf = (app) => {
        if (isRowSelected(app) || autoUids.has(app.uid)) return 0;
        return app.system ? 2 : 1;
      };
      rows.sort((a, b) => {
        const ra = rankOf(a);
        const rb = rankOf(b);
        if (ra !== rb) return ra - rb;
        const la = (a.label || (a.packages && a.packages[0]) || "").toLowerCase();
        const lb = (b.label || (b.packages && b.packages[0]) || "").toLowerCase();
        return la.localeCompare(lb);
      });

      for (const app of rows) {
        const pkgs = Array.isArray(app.packages) && app.packages.length ? app.packages : [""];
        const pkg = pkgs[0];
        const tokens = tokensForRow(app);
        const label = app.label || pkg;
        const isSel = isRowSelected(app);
        const isAuto = !isSel && autoUids.has(app.uid);

        const img = h("img", { alt: "", loading: "lazy" });
        img.dataset.iconPkg = pkg;
        const cached = iconCache.get(pkg);
        const iconBox = h("div", { class: "app-icon" + (cached ? " has-img" : "") }, img);
        if (cached) {
          img.src = cached;
          img.classList.add("loaded");
        } else {
          img.src = `/__pr_icon/${encodeURIComponent(pkg)}`;
          img.addEventListener("load", () => {
            img.classList.add("loaded");
            iconBox.classList.add("has-img");
          }, { once: true });
          img.addEventListener("error", () => {
            img.remove();
            iconBox.classList.remove("has-img");
            if (iconCache.has(pkg)) {
              onIconReady(pkg, iconCache.get(pkg));
            } else {
              enqueueIconFallback(pkg, app.userId || 0, () => {});
            }
          }, { once: true });
        }

        if (!cached) {
          const initial = (label || pkg || "?").trim().charAt(0).toUpperCase() || "?";
          iconBox.appendChild(h("span", { class: "app-initial", text: initial, style: "position:absolute" }));
        }

        const check = h("span", { class: "app-check", text: "✓" });
        const row = h(
          "div",
          { class: "app-row" + (isSel ? " selected" : isAuto ? " auto-included" : "") },
          iconBox,
          h("div", { class: "app-info" },
            h("div", { class: "app-name-row" },
              h("span", { class: "app-label", text: label }),
              isAuto ? h("span", { class: "badge badge-accent auto-badge", text: t("apps.auto_badge") }) : null,
              app.system ? h("span", { class: "badge", text: "SYS" }) : null,
            ),
            h("span", { class: "app-pkg", text: `${pkg} · uid ${app.uid ?? "-"}` }),
          ),
          check,
        );
        row.addEventListener("click", () => {
          const nowSel = !isRowSelected(app);
          for (const tk of tokens) {
            if (nowSel) selected.add(tk);
            else selected.delete(tk);
          }
          row.classList.toggle("selected", nowSel);
          dirty = true;
          updateSaveBar();
          // Update only selected chip count without rebuilding the whole list
          const selChip = filterChips.children[1];
          if (selChip) selChip.textContent = t("apps.filter_selected", { n: selected.size });
        });
        listHost.appendChild(row);
      }
    }

    function promptNewProfile(p) {
      const input = h("input", { class: "input mono", placeholder: t("apps.profile_name") });
      const sheet = openSheet({
        title: t("apps.new_profile"),
        body: h("div", { class: "field" }, h("label", { class: "field-label", text: t("apps.profile_name") }), input),
        footer: [
          h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
          h("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("common.save"),
            onClick: async () => {
              const name = input.value.trim();
              if (!PROFILE_RE.test(name)) { toast("Invalid name"); return; }
              if (config.profiles[name]) { toast("Profile exists"); return; }
              const np = emptyProfile();
              np.keybox = p?.keybox || "keybox.xml";
              np.apps = [];
              const previousProfile = activeProfile;
              const previousSelected = new Set(selected);
              const previousDirty = dirty;
              config.profiles[name] = np;
              activeProfile = name;
              selected = new Set();
              const saved = await ctx.saveConfig(config).catch((err) => ({
                ok: false,
                error: err && err.message ? err.message : String(err || "Save failed"),
              }));
              if (!saved || !saved.ok) {
                delete config.profiles[name];
                activeProfile = previousProfile;
                selected = previousSelected;
                dirty = previousDirty;
                toast(t("apps.save_failed", { error: saved?.error || "Save failed" }));
                render();
                return;
              }
              dirty = false;
              sheet.close();
              render();
            },
          }),
        ],
      });
    }

    function promptProfileSettings(p) {
      const modeSel = h("select", { class: "input" },
        h("option", { value: "patch", text: t("apps.mode_patch") }),
        h("option", { value: "generation", text: t("apps.mode_generation") }),
      );
      modeSel.value = p.mode === "generation" ? "generation" : "patch";
      const kbInput = h("input", { class: "input mono", value: p.keybox || "keybox.xml" });
      const sbBroken = !!(config && config.strongBox && config.strongBox.forceBroken === true);
      const sbKbInput = h("input", {
        class: "input mono",
        value: p.keyboxStrongBox || "",
        placeholder: t("apps.keybox_strongbox_placeholder"),
        disabled: sbBroken,
      });
      const sheet = openSheet({
        title: t("apps.profile_settings"),
        body: h("div", {},
          h("div", { class: "field" }, h("label", { class: "field-label", text: t("apps.mode") }), modeSel),
          h("div", { class: "field" }, h("label", { class: "field-label", text: t("apps.keybox_label") }), kbInput),
          h("div", { class: "field" }, h("label", { class: "field-label", text: t("apps.keybox_strongbox_label") }), sbKbInput),
        ),
        footer: [
          h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
          h("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("common.save"),
            onClick: async () => {
              const previousMode = p.mode;
              const previousKeybox = p.keybox;
              const previousSbKeybox = p.keyboxStrongBox;
              p.mode = modeSel.value;
              p.keybox = kbInput.value.trim() || "keybox.xml";
              p.keyboxStrongBox = sbKbInput.value.trim();
              const saved = await ctx.saveConfig(config).catch((err) => ({
                ok: false,
                error: err && err.message ? err.message : String(err || "Save failed"),
              }));
              if (!saved || !saved.ok) {
                p.mode = previousMode;
                p.keybox = previousKeybox;
                p.keyboxStrongBox = previousSbKeybox;
                toast(t("apps.save_failed", { error: saved?.error || "Save failed" }));
                render();
                return;
              }
              sheet.close();
              render();
            },
          }),
        ],
      });
    }

    function promptManualAdd() {
      const input = h("input", { class: "input mono", placeholder: t("apps.manual_placeholder") });
      const sheet = openSheet({
        title: t("apps.manual_add"),
        body: h("div", { class: "field" }, input),
        footer: [
          h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
          h("button", {
            class: "btn btn-primary",
            type: "button",
            text: t("common.add"),
            onClick: () => {
              const v = input.value.trim();
              if (!APP_ENTRY_RE.test(v)) { toast("Invalid entry"); return; }
              selected.add(v);
              dirty = true;
              sheet.close();
              render();
            },
          }),
        ],
      });
    }

    function selectVisible() {
      const tokens = rowTokens(filteredRows());
      if (tokens.length === 0) {
        toast(t("apps.empty"));
        return;
      }
      const allSelected = tokens.every((tk) => selected.has(tk));
      for (const tk of tokens) {
        if (allSelected) selected.delete(tk);
        else selected.add(tk);
      }
      dirty = true;
      render();
    }

    async function saveAndApply() {
      if (saving) return;
      saving = true;
      updateSaveBar();
      try {
        const p = config.profiles[activeProfile];
        p.apps = [...selected];
        if (!p.patchLevel) {
          p.patchLevel = { system: "system_property", vendor: "system_property", boot: "system_property" };
        }
        const check = validateConfig(config);
        if (!check.ok) {
          toast(t("apps.save_failed", { error: check.errors[0]?.msg || "Invalid config" }));
          return;
        }
        const saved = await ctx.saveConfig(config);
        if (!saved || !saved.ok) {
          toast(t("apps.save_failed", { error: saved?.error || "Save failed" }));
          return;
        }
        dirty = false;
        let rescanError = "";
        try {
          await keyAdmin("rescan");
        } catch (err) {
          rescanError = err && err.message ? err.message : String(err || "rescan failed");
        }
        if (rescanError) toast(t("apps.rescan_failed", { error: rescanError }));
        else toast(t("apps.saved"));
        // Pick up the freshly published scope so auto-included apps show immediately.
        try {
          applyScope(await keyAdmin("scope"));
        } catch (_) { /* keep the previous auto set; the next load refreshes it */ }
        render();
      } catch (err) {
        toast(t("apps.save_failed", { error: err && err.message ? err.message : String(err || "Save failed") }));
      } finally {
        saving = false;
        updateSaveBar();
      }
    }

    mount.append(
      h("div", { class: "section-head" },
        h("div", {},
          h("h1", { class: "section-title", text: t("apps.title") }),
          h("p", { class: "section-sub", text: t("apps.sub") }),
        ),
        h("span", { class: "badge badge-accent mono", text: t("apps.selected_n", { n: selected.size }) }),
      ),
      toolbar,
      listHost,
      saveBar,
    );
    renderList();
    updateSaveBar();
  }

  return { load, render };
}
