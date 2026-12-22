// Live log viewer & diagnostic sheet.
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";

export function openLogsSheet() {
  let after = 0;
  let paused = false;
  let timer = null;

  const logBox = h("div", { class: "log-view", text: t("settings.logs_empty") });
  const pauseBtn = h("button", {
    class: "btn btn-sm",
    type: "button",
    text: t("settings.logs_pause"),
    onClick: () => {
      paused = !paused;
      pauseBtn.textContent = paused ? t("settings.logs_resume") : t("settings.logs_pause");
    },
  });
  const saveBtn = h("button", {
    class: "btn btn-sm btn-primary",
    type: "button",
    text: t("settings.logs_save"),
    onClick: async () => {
      try {
        const dir = "/storage/emulated/0/Download";
        const name = `phasetee-log-${Date.now()}.log`;
        await keyAdmin("logsWrite", { dir, name, text: logBox.textContent || "" });
        toast(t("settings.logs_saved"));
      } catch (e) {
        toast(String(e.message || e));
      }
    },
  });

  const poll = async () => {
    if (paused) return;
    try {
      const res = await keyAdmin("logs", { after, max: 200 });
      const lines = Array.isArray(res?.lines) ? res.lines : [];
      if (lines.length > 0) {
        after = res.nextAfter || after;
        const text = lines.map((l) => `${l.level || "I"} ${l.tag || ""} ${l.text || ""}`).join("\n");
        if (logBox.textContent === t("settings.logs_empty")) logBox.textContent = text;
        else logBox.textContent += "\n" + text;
        logBox.scrollTop = logBox.scrollHeight;
      }
    } catch (_) { /* ignore */ }
  };

  const sheet = openSheet({
    title: t("settings.logs_title"),
    body: h("div", {},
      h("div", { style: "display:flex;gap:8px;margin-bottom:10px" }, pauseBtn, saveBtn),
      logBox,
    ),
  });

  poll();
  timer = setInterval(poll, 1800);
  const origClose = sheet.close;
  return () => {
    if (timer) clearInterval(timer);
    origClose();
  };
}
