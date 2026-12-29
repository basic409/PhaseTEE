// PhaseTEE v1.2.0 WebUI entry: 3-tab clean shell (Home / Apps / Settings).
import { t, setLang, getLang, applyI18n } from "./i18n.js";
import { h } from "./ui.js";
import { getStatus } from "./data/status.js";
import * as configIO from "./data/config-io.js";
import { createHomeView } from "./views/home-view.js";
import { createAppsView } from "./views/apps-view.js";
import { createSettingsView } from "./views/settings-view.js";
import { openKeysSheet } from "./views/keys-sheet.js";
import { openLogsSheet } from "./views/logs-sheet.js";
import { openTakrSheet } from "./views/takr-sheet.js";
import { openOnboardingSheet } from "./views/onboarding-sheet.js";

const THEME_KEY = "teesim_theme";
try {
  const savedTheme = localStorage.getItem(THEME_KEY);
  document.documentElement.dataset.theme = savedTheme === "dark" ? "dark" : "light";
} catch (_) {
  document.documentElement.dataset.theme = "light";
}

const screens = {
  home: document.getElementById("screen-home"),
  apps: document.getElementById("screen-apps"),
  settings: document.getElementById("screen-settings"),
};
const navButtons = [...document.querySelectorAll(".dock-item")];
const healthPill = document.getElementById("health-pill");
const langBtn = document.getElementById("btn-lang");
const langLabel = document.getElementById("btn-lang-label");
const themeBtn = document.getElementById("btn-theme");

let activeTab = "home";
let closeLogsSheet = null;

const ctx = {
  async refreshStatus() {
    const st = await getStatus();
    healthPill.className = "health-pill " + (st.hookActive ? "ok" : "bad");
    healthPill.querySelector(".health-label").textContent = st.hookActive ? t("common.running") : t("common.unreachable");
    return st;
  },
  async loadConfig() {
    return configIO.load();
  },
  async saveConfig(config) {
    return configIO.save(config);
  },
  openApps() {
    switchTab("apps");
  },
  openKeysSheet() {
    openKeysSheet();
  },
  openLogsSheet() {
    if (closeLogsSheet) closeLogsSheet();
    closeLogsSheet = openLogsSheet();
  },
  openKeyboxImport() {
    switchTab("settings");
  },
  openKeyboxInspect(name) {
    switchTab("settings");
    // Trigger inspect after settings renders
    setTimeout(() => {
      const card = screens.settings.querySelector(".card");
      if (card) card.scrollIntoView({ behavior: "smooth" });
    }, 120);
  },
  openTakrSheet(opts = {}) {
    return openTakrSheet(ctx, {
      ...opts,
      onUpdated: async (res) => {
        if (opts.onUpdated) await opts.onUpdated(res);
        await views[activeTab]?.load(true);
      },
    });
  },
  openOnboardingSheet(opts = {}) {
    return openOnboardingSheet(ctx, {
      ...opts,
      onApplied: async (summary) => {
        if (opts.onApplied) await opts.onApplied(summary);
        await views[activeTab]?.load(true);
      },
    });
  },
};

const views = {
  home: createHomeView(screens.home, ctx),
  apps: createAppsView(screens.apps, ctx),
  settings: createSettingsView(screens.settings, ctx),
};

function switchTab(tab) {
  activeTab = tab;
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== tab;
  for (const btn of navButtons) btn.classList.toggle("active", btn.dataset.nav === tab);
  const v = views[tab];
  if (v) v.load().catch(() => v.render());
}

navButtons.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.nav)));

langBtn.addEventListener("click", () => {
  setLang(getLang() === "zh-CN" ? "en" : "zh-CN");
  updateLangUi();
  views[activeTab]?.render();
});

themeBtn.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
  if (activeTab === "settings") views.settings.render();
});

function updateLangUi() {
  langLabel.textContent = getLang() === "zh-CN" ? "EN" : "中";
  applyI18n(document);
}

updateLangUi();
switchTab("home");
