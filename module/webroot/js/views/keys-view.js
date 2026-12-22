// Keys view: Keystore2 DB keys and runtime keys with inspection and batch delete.
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";

export function createKeysView(mount) {
  let tab = "db";
  let dbKeys = [];
  let runtimeKeys = [];
  let dbAvailable = true;
  let selected = new Set();
  let query = "";

  async function load() {
    selected.clear();
    const [db, rt] = await Promise.all([
      keyAdmin("keysDb").catch(() => ({ ok: false, available: false, keys: [] })),
      keyAdmin("list").catch(() => ({ ok: false, keys: [] })),
    ]);
    dbAvailable = db ? db.available !== false : false;
    dbKeys = Array.isArray(db?.keys) ? db.keys : [];
    runtimeKeys = Array.isArray(rt?.keys) ? rt.keys : [];
    render();
  }

  async function inspectAlias(alias) {
    try {
      const res = await keyAdmin("inspect", { alias });
      const cert = res?.cert || {};
      const att = res?.attestation || {};
      const body = h(
        "div",
        {},
        h("div", { class: "kv-grid" },
          kv("Alias", res?.alias || alias),
          kv("Subject", cert.subject || "—"),
          kv("Issuer", cert.issuer || "—"),
          kv("Security Level", att.securityLevel || cert.securityLevel || "—"),
          kv("Algorithm", cert.keyAlgorithm || "—"),
          kv("Serial", cert.serial || "—"),
        ),
      );
      openSheet({ title: t("keys.inspect_btn"), body });
    } catch (e) {
      toast(String(e.message || e));
    }
  }

  function kv(k, v) {
    return h("div", { class: "kv-box" }, h("div", { class: "kv-k", text: k }), h("div", { class: "kv-v", text: String(v) }));
  }

  function render() {
    mount.innerHTML = "";
    const seg = h("div", { class: "segment" });
    for (const [id, label] of [["db", t("keys.tab_db")], ["runtime", t("keys.tab_runtime")]]) {
      seg.appendChild(h("button", {
        class: "seg-btn" + (tab === id ? " active" : ""),
        type: "button",
        text: label,
        onClick: () => { tab = id; selected.clear(); render(); },
      }));
    }

    const search = h("input", {
      class: "input",
      placeholder: t("keys.search"),
      value: query,
      onInput: () => { query = search.value; renderList(); },
    });
    const listHost = h("div", { class: "list-stack" });

    const renderList = () => {
      listHost.innerHTML = "";
      const q = query.trim().toLowerCase();
      if (tab === "db") {
        if (!dbAvailable) {
          listHost.appendChild(h("div", { class: "card empty-state", text: t("keys.db_unavailable") }));
          return;
        }
        const rows = dbKeys.filter((k) => {
          if (!q) return true;
          return [k.alias, k.package, String(k.uid || "")].some((v) => String(v || "").toLowerCase().includes(q));
        });
        if (rows.length === 0) {
          listHost.appendChild(h("div", { class: "card empty-state", text: t("keys.empty") }));
          return;
        }
        for (const k of rows) {
          const isSel = selected.has(k.id);
          listHost.appendChild(h(
            "div",
            { class: "item-card", onClick: () => { if (isSel) selected.delete(k.id); else selected.add(k.id); render(); } },
            h("div", { class: "item-head" },
              h("span", { class: "item-title", text: k.alias || k.package || ("id " + k.id) }),
              h("span", { class: "badge " + (isSel ? "badge-accent" : "badge-muted"), text: isSel ? "✓" : (k.state || "key") }),
            ),
            h("div", { class: "item-meta", text: `${k.package || "-"} · uid ${k.uid ?? "-"} · ${k.keybox || k.class || ""}` }),
          ));
        }
      } else {
        const rows = runtimeKeys.filter((k) => {
          if (!q) return true;
          return [k.alias, k.securityLevel, k.ours ? "ours" : ""].some((v) => String(v || "").toLowerCase().includes(q));
        });
        if (rows.length === 0) {
          listHost.appendChild(h("div", { class: "card empty-state", text: t("keys.empty") }));
          return;
        }
        for (const k of rows) {
          listHost.appendChild(h(
            "div",
            { class: "item-card" },
            h("div", { class: "item-head" },
              h("span", { class: "item-title mono", text: k.alias || "—" }),
              h("span", { class: "badge " + (k.ours ? "badge-accent" : "badge-muted"), text: k.ours ? "ours" : (k.securityLevel || "key") }),
            ),
            h("div", { class: "btn-row" },
              h("button", {
                class: "btn btn-sm",
                type: "button",
                text: t("keys.inspect_btn"),
                onClick: () => inspectAlias(k.alias),
              }),
            ),
          ));
        }
      }
    };

    const delBtn = h("button", {
      class: "btn btn-danger btn-sm",
      type: "button",
      disabled: selected.size === 0,
      text: t("keys.delete_selected", { n: selected.size }),
      onClick: async () => {
        const ids = [...selected];
        if (ids.length === 0) return;
        try {
          const res = await keyAdmin("keysDbDelete", { ids });
          toast(t("keys.deleted", { n: res?.deleted ?? ids.length }));
          await load();
        } catch (e) {
          toast(String(e.message || e));
        }
      },
    });

    mount.append(
      h("div", { class: "section-head" },
        h("div", {},
          h("h1", { class: "section-title", text: t("keys.title") }),
          h("p", { class: "section-sub", text: t("keys.sub") }),
        ),
        h("button", { class: "btn btn-sm", type: "button", text: t("common.refresh"), onClick: load }),
      ),
      h("div", { class: "row-between" }, seg, delBtn),
      search,
      listHost,
    );
    renderList();
  }

  return { load, render };
}
