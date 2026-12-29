// Minimal 2-step T.A.K.R. Keybox updater: open browser to download, then one-tap import.
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";
import { openExternalUrl } from "../bridge/shell.js";

const TAKR_HOME_URL = "https://keybox.kowx712.cc/";

function badgeClassFor(item) {
  if (!item) return "badge";
  if (item.tier === 0 || item.tier === 1) return "badge badge-ok";
  if (item.tier === 2) return "badge badge-accent";
  return "badge badge-warn";
}

function renderInspectionSummary(inspection, sourceFile, meta) {
  const keys = Array.isArray(inspection?.keys) ? inspection.keys : [];
  const first = keys[0] || {};
  const vb = String(inspection?.provisioningVerifiedBootState || "").trim();
  const isBad = !!first.revoked || (vb && vb.toLowerCase() !== "green");
  const lines = [];
  if (sourceFile) lines.push(t("takr.imported_from", { file: sourceFile }));
  if (meta && Number(meta.scannedCount) > 1) {
    lines.push(t("takr.scan_stats", { scanned: meta.scannedCount, usable: meta.usableCount ?? 0 }));
  }
  lines.push(
    `${first.googleSigned ? t("settings.keybox_trust_google") : t("settings.keybox_trust_unknown")} · ` +
    `${first.revoked ? t("settings.keybox_revoked") : t("settings.keybox_valid")}` +
    (vb ? ` · RKP ${vb}` : ""),
  );
  return h("div", { class: "banner " + (isBad ? "banner-warn" : "banner-ok") },
    h("div", {}, ...lines.map((line) => h("div", { text: line }))),
  );
}

export function openTakrSheet(ctx, opts = {}) {
  let recommended = null;
  let busy = false;
  let downloadStartedAt = 0;
  let browserOpened = false;
  let returnedFromBrowser = false;
  let installResult = null;
  let installError = "";
  let closed = false;

  const content = h("div", { class: "takr-sheet-body" });

  const sheet = openSheet({
    title: t("takr.title"),
    body: content,
    footer: [
      h("button", {
        class: "btn",
        type: "button",
        text: t("common.close"),
        onClick: () => cleanupAndClose(),
      }),
    ],
  });

  const onVisibilityChange = () => {
    if (!document.hidden && downloadStartedAt > 0 && !returnedFromBrowser && !closed) {
      returnedFromBrowser = true;
      render();
    }
  };
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }

  function cleanupAndClose() {
    if (closed) return;
    closed = true;
    if (typeof document !== "undefined" && document.removeEventListener) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    sheet.close();
  }

  const origOnClick = sheet.root?.onclick;
  if (sheet.root) {
    sheet.root.onclick = (e) => {
      if (e.target === sheet.root) {
        cleanupAndClose();
      } else if (origOnClick) {
        origOnClick(e);
      }
    };
  }

  // Non-blocking background lookup: if an RKP green entry is found, Step 1 deep-links straight to it.
  async function prefetchRecommended() {
    try {
      const res = await keyAdmin("takrCandidates", { refresh: false });
      if (closed) return;
      const list = Array.isArray(res?.candidates) ? res.candidates : [];
      if (list.length > 0) {
        recommended = list[0];
        render();
      }
    } catch (_) {
      // Silently fall back to TAKR_HOME_URL; never block or clutter the 2-step flow.
    }
  }

  async function handleOpenBrowser() {
    const targetUrl = (recommended && recommended.pageUrl) ? recommended.pageUrl : TAKR_HOME_URL;
    downloadStartedAt = Date.now();
    browserOpened = true;
    returnedFromBrowser = false;
    installError = "";
    const r = await openExternalUrl(targetUrl);
    if (!r.ok) {
      toast(r.error || t("takr.open_failed"));
    } else {
      toast(t("takr.browser_opened_simple"));
    }
    render();
  }

  async function handleImportLatest() {
    if (busy) return;
    busy = true;
    installError = "";
    installResult = null;
    render();
    try {
      const sinceMs = downloadStartedAt > 0 ? Math.max(0, downloadStartedAt - 60000) : 0;
      const res = await keyAdmin("takrImportDownload", {
        name: "keybox.xml",
        activate: true,
        sinceMs,
      });
      if (closed) return;
      installResult = res;
      toast(t("takr.installed_ok", { name: res.name || "keybox.xml" }));
      if (opts.onUpdated) await opts.onUpdated(res);
    } catch (e) {
      if (closed) return;
      installError = e && e.message ? e.message : String(e);
      toast(installError);
    } finally {
      if (!closed) {
        busy = false;
        render();
      }
    }
  }

  function render() {
    content.innerHTML = "";

    const step2Active = browserOpened || returnedFromBrowser;

    const step1Card = h("div", { class: "takr-step-card" },
      h("div", { class: "hero-row" },
        h("div", { class: "setting-title", text: t("takr.step1_title") }),
        recommended ? h("span", {
          class: badgeClassFor(recommended),
          text: `TAKR #${recommended.id}${recommended.badge ? " · " + recommended.badge : ""}`,
        }) : null,
      ),
      h("div", { class: "setting-desc", text: t("takr.step1_desc") }),
      h("button", {
        class: "btn btn-block" + (!step2Active ? " btn-primary" : ""),
        type: "button",
        disabled: busy,
        text: t("takr.step1_btn"),
        onClick: handleOpenBrowser,
      }),
    );

    const step2Card = h("div", { class: "takr-step-card takr-return-banner" + (step2Active ? " active" : "") },
      h("div", { class: "setting-title", text: t("takr.step2_title") }),
      h("div", { class: "setting-desc", text: t("takr.return_desc") }),
      h("button", {
        class: "btn btn-block" + (step2Active ? " btn-primary" : ""),
        type: "button",
        disabled: busy,
        text: busy ? t("takr.importing") : t("takr.import_latest_btn"),
        onClick: handleImportLatest,
      }),
    );

    content.appendChild(step1Card);
    content.appendChild(step2Card);

    if (installResult) {
      content.appendChild(renderInspectionSummary(installResult.inspection, installResult.sourceFile, installResult));
    }
    if (installError) {
      content.appendChild(h("div", { class: "banner banner-danger", text: installError }));
    }
  }

  render();
  prefetchRecommended();
  return { close: cleanupAndClose };
}
