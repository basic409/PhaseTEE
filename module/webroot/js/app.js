// Application composition root & in-memory router (no hash history).
import { initLang, getLang, setLang, t, applyI18n, onLangChange } from "./i18n.js";
import { createOverviewView } from "./views/overview-view.js";
import { createProfilesView } from "./views/profiles-view.js";
import { createKeyboxesView } from "./views/keyboxes-view.js";
import { createKeysView } from "./views/keys-view.js";
import { createLogsView } from "./views/logs-view.js";

const healthPill = document.getElementById("health-pill");
const versionSub = document.getElementById("module-version");
const btnLang = document.getElementById("btn-lang");
const btnLangLabel = document.getElementById("btn-lang-label");
const btnTheme = document.getElementById("btn-theme");

function setHealth(status) {
  const ok = !!(status && status.reachable);
  healthPill.classList.toggle("ok", ok);
  healthPill.classList.toggle("off", !ok);
  const label = healthPill.querySelector(".health-label");
  if (label) label.textContent = ok ? t("common.running") : t("common.unreachable");
  if (status && status.version) {
    versionSub.textContent = status.version;
  }
}

function initTheme() {
  let saved = "dark";
  try { saved = localStorage.getItem("teesim_theme") || "dark"; } catch (_) { /* ignore */ }
  document.documentElement.setAttribute("data-theme", saved === "light" ? "light" : "dark");
}

initTheme();
initLang();
applyI18n(document);
btnLangLabel.textContent = getLang() === "zh-CN" ? "中" : "EN";

btnTheme.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") === "light" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", cur);
  try { localStorage.setItem("teesim_theme", cur); } catch (_) { /* ignore */ }
});

btnLang.addEventListener("click", () => {
  const next = getLang() === "zh-CN" ? "en" : "zh-CN";
  setLang(next);
  btnLangLabel.textContent = next === "zh-CN" ? "中" : "EN";
});

const ctx = { onHealth: setHealth };

const views = {
  overview: createOverviewView(document.getElementById("screen-overview"), ctx),
  profiles: createProfilesView(document.getElementById("screen-profiles"), ctx),
  keyboxes: createKeyboxesView(document.getElementById("screen-keyboxes"), ctx),
  keys: createKeysView(document.getElementById("screen-keys"), ctx),
  logs: createLogsView(document.getElementById("screen-logs"), ctx),
};

let current = "overview";

function show(name) {
  if (!views[name]) name = "overview";
  if (current === "logs" && name !== "logs") {
    views.logs.stop?.();
  }
  current = name;
  for (const [id, view] of Object.entries(views)) {
    const sec = document.getElementById("screen-" + id);
    sec.hidden = id !== name;
    const btn = document.querySelector(`.navitem[data-nav="${id}"]`);
    if (btn) {
      btn.classList.toggle("active", id === name);
      if (id === name) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    }
  }
  views[name].load();
}

for (const btn of document.querySelectorAll(".navitem")) {
  btn.addEventListener("click", () => show(btn.dataset.nav));
}

onLangChange(() => {
  applyI18n(document);
  if (views[current]?.render) views[current].render();
});

show("overview");
