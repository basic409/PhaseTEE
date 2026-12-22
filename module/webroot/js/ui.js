// Small DOM & UI helpers shared across views.
import { t } from "./i18n.js";

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === "checked" || k === "disabled" || k === "hidden") {
      el[k] = !!v;
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return el;
}

let toastTimer = null;
export function toast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = String(msg);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
}

export function openSheet({ title, body, footer }) {
  const root = document.getElementById("modal-root");
  const close = () => {
    root.hidden = true;
    root.innerHTML = "";
  };
  root.innerHTML = "";
  const sheet = h(
    "div",
    { class: "sheet" },
    h(
      "div",
      { class: "sheet-head" },
      h("h2", { class: "sheet-title", text: title }),
      h("button", { class: "btn btn-sm", type: "button", text: t("common.close"), onClick: close }),
    ),
    h("div", { class: "sheet-body" }, body),
    footer ? h("div", { class: "sheet-foot" }, footer) : null,
  );
  root.appendChild(sheet);
  root.hidden = false;
  root.onclick = (e) => { if (e.target === root) close(); };
  return { close, root, sheet };
}

export function confirmDialog(title, message, onConfirm) {
  const root = document.getElementById("confirm-root");
  const close = () => { root.hidden = true; root.innerHTML = ""; };
  const body = h(
    "div",
    { class: "sheet" },
    h("div", { class: "sheet-head" }, h("h2", { class: "sheet-title", text: title })),
    h("div", { class: "sheet-body" }, h("p", { class: "muted", text: message })),
    h(
      "div",
      { class: "sheet-foot" },
      h("button", { class: "btn", type: "button", text: t("common.cancel"), onClick: close }),
      h("button", {
        class: "btn btn-danger",
        type: "button",
        text: t("common.confirm"),
        onClick: () => { close(); onConfirm(); },
      }),
    ),
  );
  root.innerHTML = "";
  root.appendChild(body);
  root.hidden = false;
  root.onclick = (e) => { if (e.target === root) close(); };
}

export function toggleSwitch(on, onToggle) {
  let state = !!on;
  const btn = h("button", {
    class: "switch" + (state ? " on" : ""),
    type: "button",
    role: "switch",
    "aria-checked": state ? "true" : "false",
    onClick: () => {
      state = !state;
      btn.classList.toggle("on", state);
      btn.setAttribute("aria-checked", state ? "true" : "false");
      onToggle(state);
    },
  });
  return btn;
}
