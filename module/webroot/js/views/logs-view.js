// Logs view: live log stream with level filter, search, pause/resume, and export.
import { t } from "../i18n.js";
import { h, toast } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";

export function createLogsView(mount) {
  let lines = [];
  let after = 0;
  let level = "ALL";
  let query = "";
  let paused = false;
  let timer = null;
  let loaded = false;

  async function poll() {
    if (paused) return;
    try {
      const res = await keyAdmin("logs", { after, max: 300 });
      const incoming = Array.isArray(res?.lines) ? res.lines : [];
      if (incoming.length > 0) {
        lines = lines.concat(incoming).slice(-800);
        after = res.nextAfter ?? (lines[lines.length - 1]?.seq ?? after);
        renderList();
      }
    } catch (_) {
      // ignore transient daemon restarts
    }
  }

  async function load() {
    if (!loaded) {
      loaded = true;
      await poll();
      render();
      timer = setInterval(poll, 2500);
    } else {
      render();
    }
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  function filteredLines() {
    const q = query.trim().toLowerCase();
    return lines.filter((ln) => {
      const lv = String(ln.level || "I").toUpperCase();
      if (level !== "ALL" && lv !== level) return false;
      if (q && !String(ln.text || "").toLowerCase().includes(q)) return false;
      return true;
    });
  }

  let logBox = null;
  function renderList() {
    if (!logBox) return;
    const rows = filteredLines();
    logBox.innerHTML = "";
    if (rows.length === 0) {
      logBox.appendChild(h("div", { class: "muted", text: t("logs.empty") }));
      return;
    }
    for (const ln of rows) {
      const lv = String(ln.level || "I").toUpperCase().slice(0, 1);
      logBox.appendChild(h(
        "div",
        { class: "log-line log-" + lv, text: `[${ln.tag || "TEESim"}] ${ln.text || ""}` },
      ));
    }
    logBox.scrollTop = logBox.scrollHeight;
  }

  function render() {
    mount.innerHTML = "";
    const levelChips = h("div", { class: "chips" });
    for (const lv of ["ALL", "E", "W", "I", "D"]) {
      levelChips.appendChild(h("button", {
        class: "chip" + (level === lv ? " active" : ""),
        type: "button",
        text: lv,
        onClick: () => { level = lv; render(); },
      }));
    }

    const search = h("input", {
      class: "input",
      placeholder: t("logs.search"),
      value: query,
      onInput: () => { query = search.value; renderList(); },
    });

    logBox = h("div", { class: "log-box" });

    mount.append(
      h("div", { class: "section-head" },
        h("div", {},
          h("h1", { class: "section-title", text: t("logs.title") }),
          h("p", { class: "section-sub", text: t("logs.sub") }),
        ),
        h("button", { class: "btn btn-sm", type: "button", text: t("common.refresh"), onClick: poll }),
      ),
      h("div", { class: "btn-row" },
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: paused ? t("logs.resume") : t("logs.pause"),
          onClick: () => { paused = !paused; render(); },
        }),
        h("button", {
          class: "btn btn-sm",
          type: "button",
          text: t("logs.clear"),
          onClick: () => { lines = []; renderList(); },
        }),
        h("button", {
          class: "btn btn-sm btn-primary",
          type: "button",
          text: t("logs.save"),
          onClick: async () => {
            const text = filteredLines().map((l) => `[${l.level || "I"}][${l.tag || "TEESim"}] ${l.text || ""}`).join("\n") + "\n";
            try {
              const r = await keyAdmin("logsWrite", { dir: "/sdcard/Download", name: "teesim-log.txt", text });
              toast(r?.path ? "Saved: " + r.path : t("logs.saved"));
            } catch (e) {
              toast(String(e.message || e));
            }
          },
        }),
      ),
      levelChips,
      search,
      logBox,
    );
    renderList();
  }

  return { load, render, stop };
}
