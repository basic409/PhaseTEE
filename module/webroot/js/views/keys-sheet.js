// Keys batch manager sheet: lightweight per-row updates, select-all, optimistic removal.
import { t } from "../i18n.js";
import { h, toast, openSheet, confirmDialog } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";

export function openKeysSheet() {
  let tab = "db";
  let dbKeys = [];
  let runtimeKeys = [];
  let dbAvailable = true;
  let query = "";
  let selected = new Set();
  let sheetRef = null;

  const listHost = h("div", { class: "app-list", style: "margin-top:10px" });
  const search = h("input", {
    class: "input",
    placeholder: t("settings.keys_search"),
    onInput: () => { query = search.value; renderList(); },
  });
  const countBadge = h("span", { class: "badge badge-accent", text: "0" });
  const selectAllBtn = h("button", { class: "btn btn-sm", type: "button", text: t("settings.keys_select_all") });
  const clearBtn = h("button", { class: "btn btn-sm btn-ghost", type: "button", text: t("settings.keys_clear") });
  const delBtn = h("button", { class: "btn btn-sm btn-danger", type: "button", text: t("settings.keys_delete_n", { n: 0 }) });
  const seg = h("div", { class: "chips" });

  function updateActionBar() {
    countBadge.textContent = String(selected.size);
    delBtn.textContent = t("settings.keys_delete_n", { n: selected.size });
    delBtn.disabled = selected.size === 0;
  }

  function filteredRows() {
    const q = query.trim().toLowerCase();
    if (tab === "db") {
      return dbKeys.filter((k) => {
        if (!q) return true;
        return [k.alias, k.package, String(k.uid || "")].some((v) => String(v || "").toLowerCase().includes(q));
      });
    }
    return runtimeKeys.filter((k) => {
      if (!q) return true;
      return [k.alias, k.securityLevel, k.ours ? "ours" : ""].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }

  function renderList() {
    listHost.innerHTML = "";
    if (tab === "db" && !dbAvailable) {
      listHost.appendChild(h("div", { class: "card empty-state", text: t("settings.keys_db_unavailable") }));
      return;
    }
    const rows = filteredRows();
    if (rows.length === 0) {
      listHost.appendChild(h("div", { class: "card empty-state", text: t("settings.keys_empty") }));
      return;
    }
    for (const k of rows) {
      if (tab === "db") {
        const isSel = selected.has(k.id);
        const row = h(
          "div",
          { class: "app-row" + (isSel ? " selected" : "") },
          h("div", { class: "app-info" },
            h("div", { class: "app-name-row" },
              h("span", { class: "app-label", text: k.alias || k.package || `id ${k.id}` }),
              h("span", { class: "badge", text: k.state || "key" }),
            ),
            h("span", { class: "app-pkg", text: `${k.package || "-"} · uid ${k.uid ?? "-"} · ${k.keybox || k.class || ""}` }),
          ),
          h("span", { class: "app-check", text: "✓" }),
        );
        row.addEventListener("click", () => {
          if (selected.has(k.id)) selected.delete(k.id);
          else selected.add(k.id);
          row.classList.toggle("selected", selected.has(k.id));
          updateActionBar();
        });
        listHost.appendChild(row);
      } else {
        listHost.appendChild(
          h("div", { class: "app-row" },
            h("div", { class: "app-info" },
              h("span", { class: "app-label mono", text: k.alias || "—" }),
              h("span", { class: "app-pkg", text: k.ours ? "ours" : (k.securityLevel || "key") }),
            ),
          ),
        );
      }
    }
  }

  function renderTabs() {
    seg.innerHTML = "";
    for (const [id, label] of [["db", t("settings.keys_tab_db")], ["runtime", t("settings.keys_tab_runtime")]]) {
      seg.appendChild(h("button", {
        class: "chip" + (tab === id ? " active" : ""),
        type: "button",
        text: label,
        onClick: () => { tab = id; selected.clear(); updateActionBar(); renderTabs(); renderList(); },
      }));
    }
  }

  selectAllBtn.addEventListener("click", () => {
    for (const k of filteredRows()) {
      if (k.id != null) selected.add(k.id);
    }
    renderList();
    updateActionBar();
  });
  clearBtn.addEventListener("click", () => {
    selected.clear();
    renderList();
    updateActionBar();
  });
  delBtn.addEventListener("click", () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    confirmDialog(t("common.confirm"), t("settings.keys_delete_confirm", { n: ids.length }), async () => {
      try {
        delBtn.disabled = true;
        const res = await keyAdmin("keysDbDelete", { ids });
        const removed = new Set(ids);
        dbKeys = dbKeys.filter((k) => !removed.has(k.id));
        selected.clear();
        toast(t("settings.keys_deleted", { n: res?.deleted ?? ids.length }));
        renderList();
        updateActionBar();
      } catch (e) {
        toast(String(e.message || e));
        updateActionBar();
      }
    });
  });

  const body = h(
    "div",
    {},
    h("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:8px" },
      seg,
      countBadge,
    ),
    h("div", { style: "display:flex;gap:8px;margin-top:10px" }, search),
    h("div", { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px" },
      h("div", { style: "display:flex;gap:6px" }, selectAllBtn, clearBtn),
      delBtn,
    ),
    listHost,
  );

  sheetRef = openSheet({ title: t("settings.keys_title"), body });
  renderTabs();
  updateActionBar();
  (async () => {
    const [db, rt] = await Promise.all([
      keyAdmin("keysDb").catch(() => ({ ok: false, available: false, keys: [] })),
      keyAdmin("list").catch(() => ({ ok: false, keys: [] })),
    ]);
    dbAvailable = db ? db.available !== false : false;
    dbKeys = Array.isArray(db?.keys) ? db.keys : [];
    runtimeKeys = Array.isArray(rt?.keys) ? rt.keys : [];
    renderList();
  })();
}
