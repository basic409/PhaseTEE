// Keyboxes view: list, inspect chain/revocation, import XML, rename/delete, and RKP controls.
import { t } from "../i18n.js";
import { h, toast, openSheet, confirmDialog, toggleSwitch } from "../ui.js";
import * as keyboxIO from "../data/keybox-io.js";
import { readRkpProps, deleteRkpProp, restoreRkpProp, setRkpProp } from "../data/rkp-io.js";
import { keyAdmin } from "../data/keyadmin.js";

export function createKeyboxesView(mount) {
  let files = [];
  let rkpRows = [];
  let inspecting = {};

  async function load() {
    const [list, rkp] = await Promise.all([keyboxIO.listKeyboxes(), readRkpProps().catch(() => [])]);
    files = list;
    rkpRows = rkp;
    render();
  }

  function trustLabel(rootAuthority) {
    switch (rootAuthority) {
      case "google": return t("keyboxes.trust_google");
      case "aosp": return t("keyboxes.trust_aosp");
      case "knox": return t("keyboxes.trust_knox");
      case "none": return t("keyboxes.trust_none");
      default: return t("keyboxes.trust_unknown");
    }
  }

  function openImportSheet() {
    const nameInput = h("input", { class: "input mono", value: "keybox.xml" });
    const fileInput = h("input", { type: "file", accept: ".xml,text/xml,application/xml" });
    const xmlArea = h("textarea", { class: "textarea", placeholder: t("keyboxes.import_placeholder") });

    fileInput.addEventListener("change", async () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      xmlArea.value = await f.text();
      if (f.name) nameInput.value = f.name;
    });

    const body = h(
      "div",
      {},
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("keyboxes.import_file") }),
        fileInput,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("keyboxes.import_name") }),
        nameInput,
      ),
      h("div", { class: "field" },
        h("label", { class: "field-label", text: t("keyboxes.import_xml") }),
        xmlArea,
      ),
    );

    const sheet = openSheet({
      title: t("keyboxes.import_title"),
      body,
      footer: [
        h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => sheet.close() }),
        h("button", {
          class: "btn btn-primary",
          type: "button",
          text: t("keyboxes.import_submit"),
          onClick: async () => {
            let res = await keyboxIO.importKeybox(nameInput.value, xmlArea.value, files, false);
            if (res.exists) {
              res = await keyboxIO.importKeybox(nameInput.value, xmlArea.value, files, true);
            }
            if (res.ok) {
              toast(t("keyboxes.imported"));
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
      const body = h(
        "div",
        {},
        h("div", { class: "kv-grid" },
          kv("Device ID", res?.deviceId || "—"),
          kv("Root Authority", trustLabel(first.rootAuthority)),
          kv("Chain Verified", first.chainVerified ? "✓" : "✗"),
          kv("Google Signed", first.googleSigned ? "✓" : "✗"),
          kv("Revoked", first.revoked ? t("keyboxes.revoked") : t("keyboxes.valid")),
          kv("Keys", String(keys.length)),
          ...(vbState ? [kv(t("keyboxes.vb_state"), vbState)] : []),
        ),
        ...(vbWarn
          ? [h("div", { class: "card", style: "margin-top:10px;border-color:var(--warn,#d97706);color:var(--warn,#d97706)", text: t("keyboxes.rkp_vb_warn", { state: vbState }) })]
          : []),
      );
      openSheet({ title: `${t("keyboxes.inspect_title")}: ${name}`, body });
    } catch (e) {
      toast(String(e.message || e));
    } finally {
      inspecting[name] = false;
      render();
    }
  }

  function kv(k, v) {
    return h("div", { class: "kv-box" }, h("div", { class: "kv-k", text: k }), h("div", { class: "kv-v", text: String(v) }));
  }

  function render() {
    mount.innerHTML = "";
    mount.appendChild(
      h(
        "div",
        { class: "section-head" },
        h("div", {},
          h("h1", { class: "section-title", text: t("keyboxes.title") }),
          h("p", { class: "section-sub", text: t("keyboxes.sub") }),
        ),
        h("button", {
          class: "btn btn-primary btn-sm",
          type: "button",
          text: t("keyboxes.import_btn"),
          onClick: openImportSheet,
        }),
      ),
    );

    if (files.length === 0) {
      mount.appendChild(h("div", { class: "card empty-state", text: t("keyboxes.empty") }));
    } else {
      const stack = h("div", { class: "list-stack" });
      for (const name of files) {
        stack.appendChild(
          h(
            "div",
            { class: "item-card" },
            h(
              "div",
              { class: "item-head" },
              h("span", { class: "item-title mono", text: name }),
              h("span", { class: "badge badge-accent", text: ".xml" }),
            ),
            h(
              "div",
              { class: "btn-row" },
              h("button", {
                class: "btn btn-sm btn-primary",
                type: "button",
                disabled: !!inspecting[name],
                text: inspecting[name] ? t("keyboxes.inspecting") : t("keyboxes.inspect_btn"),
                onClick: () => inspectKeybox(name),
              }),
              h("button", {
                class: "btn btn-sm",
                type: "button",
                text: t("common.rename"),
                onClick: () => {
                  const input = h("input", { class: "input mono", value: name });
                  const s = openSheet({
                    title: t("common.rename"),
                    body: h("div", { class: "field" }, input),
                    footer: [
                      h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: () => s.close() }),
                      h("button", {
                        class: "btn btn-primary",
                        type: "button",
                        text: t("common.save"),
                        onClick: async () => {
                          const res = await keyboxIO.renameKeybox(name, input.value, files);
                          if (res.ok) { s.close(); await load(); } else toast(res.error || "Rename failed");
                        },
                      }),
                    ],
                  });
                },
              }),
              h("button", {
                class: "btn btn-sm btn-danger",
                type: "button",
                text: t("common.delete"),
                onClick: () => confirmDialog(t("common.delete"), `Delete ${name}?`, async () => {
                  const res = await keyboxIO.deleteKeybox(name);
                  if (res.ok) await load(); else toast(res.error || "Delete failed");
                }),
              }),
            ),
          ),
        );
      }
      mount.appendChild(stack);
    }

    if (rkpRows.length > 0) {
      const rkpCard = h(
        "section",
        { class: "card" },
        h("div", { class: "section-title", text: t("keyboxes.rkp_title") }),
        h("div", { class: "section-sub", text: t("keyboxes.rkp_sub") }),
        h("div", { class: "divider" }),
      );
      for (const row of rkpRows) {
        if (row.kind === "toggle") {
          rkpCard.appendChild(h(
            "div",
            { class: "toggle-row" },
            h("div", { class: "toggle-text" },
              h("div", { class: "toggle-title mono", text: row.name }),
              h("div", { class: "toggle-desc", text: row.value }),
            ),
            toggleSwitch(row.on, async (v) => {
              await setRkpProp(row.name, v);
              await load();
            }),
          ));
        } else {
          rkpCard.appendChild(h(
            "div",
            { class: "row-between", style: "padding:6px 0" },
            h("div", {},
              h("div", { class: "toggle-title mono", text: row.name }),
              h("div", { class: "toggle-desc", text: `${row.kind === "deleted" ? t("keyboxes.rkp_deleted") : t("keyboxes.rkp_active")} · ${row.value || "unset"}` }),
            ),
            h("button", {
              class: "btn btn-sm " + (row.kind === "deleted" ? "btn-primary" : "btn-danger"),
              type: "button",
              text: row.kind === "deleted" ? t("keyboxes.rkp_restore") : t("keyboxes.rkp_delete"),
              onClick: async () => {
                if (row.kind === "deleted") await restoreRkpProp(row.name);
                else await deleteRkpProp(row.name);
                await load();
              },
            }),
          ));
        }
      }
      mount.appendChild(rkpCard);
    }
  }

  return { load, render };
}
