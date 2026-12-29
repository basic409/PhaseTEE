// In-module T.A.K.R. (https://keybox.kowx712.cc) Keybox finder & direct installer.
// 3-tier download flow:
//   1. PhaseRoot Manager sandboxed picker (window.ksu.openTakrPicker) -> /takr/install
//   2. KernelSU / APatch / WebUI-X embedded iframe postMessage -> /takr/install
//   3. Fallback: browser download + one-tap recursive /takr/import-download
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";
import { hasTakrPicker, openTakrPicker } from "../bridge/ksu.js";
import { openExternalUrl } from "../bridge/shell.js";

const TAKR_ORIGIN = "https://keybox.kowx712.cc";

function badgeClassFor(item) {
  if (!item) return "badge";
  if (item.tier === 0 || item.tier === 1) return "badge badge-ok";
  if (item.tier === 2) return "badge badge-accent";
  return "badge badge-warn";
}

function shortDate(iso) {
  return iso ? String(iso).slice(0, 10) : "—";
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
  let loading = true;
  let busy = false;
  let busyLabel = "";
  let errorMsg = "";
  let data = null;
  let downloadStartedAt = 0;
  let installResult = null;
  let installError = "";
  let activeIframeItem = null;
  let iframeReady = false;
  let iframeBlocked = false;
  let iframeEl = null;
  let handshakeTimer = null;
  let blockedTimer = null;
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

  function clearIframeTimers() {
    if (handshakeTimer) { clearInterval(handshakeTimer); handshakeTimer = null; }
    if (blockedTimer) { clearTimeout(blockedTimer); blockedTimer = null; }
  }

  function closeIframe() {
    clearIframeTimers();
    activeIframeItem = null;
    iframeReady = false;
    iframeBlocked = false;
    iframeEl = null;
  }

  function sendHandshake() {
    try {
      if (iframeEl && iframeEl.contentWindow) {
        iframeEl.contentWindow.postMessage({ type: "handshake" }, TAKR_ORIGIN);
      }
    } catch (_) {}
  }

  const onMessage = (e) => {
    if (closed || !activeIframeItem) return;
    if (e.origin !== TAKR_ORIGIN) return;
    const msg = e.data || {};
    if (msg.type === "handshake_ack") {
      iframeReady = true;
      iframeBlocked = false;
      clearIframeTimers();
      render();
      return;
    }
    if (msg.type === "download" && msg.url) {
      const dlUrl = String(msg.url);
      closeIframe();
      installFromDirectUrl(dlUrl);
    }
  };
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("message", onMessage);
  }

  function cleanupAndClose() {
    if (closed) return;
    closed = true;
    clearIframeTimers();
    if (typeof window !== "undefined" && window.removeEventListener) {
      window.removeEventListener("message", onMessage);
    }
    sheet.close();
  }

  const origOnClick = sheet.root?.onclick;
  if (sheet.root) {
    sheet.root.onclick = (e) => {
      if (e.target === sheet.root) cleanupAndClose();
      else if (origOnClick) origOnClick(e);
    };
  }

  async function loadCandidates(refresh = false) {
    loading = true;
    errorMsg = "";
    render();
    try {
      const res = await keyAdmin("takrCandidates", { refresh });
      if (closed) return;
      data = res || null;
      if (res && res.error && (!res.candidates || res.candidates.length === 0)) {
        errorMsg = res.error;
      }
    } catch (e) {
      if (closed) return;
      errorMsg = e && e.message ? e.message : String(e);
    } finally {
      if (!closed) {
        loading = false;
        render();
      }
    }
  }

  async function installFromDirectUrl(rawUrl) {
    if (busy) return;
    busy = true;
    busyLabel = t("takr.installing_from_takr");
    installError = "";
    installResult = null;
    render();
    try {
      const res = await keyAdmin("takrInstall", {
        url: rawUrl,
        name: "keybox.xml",
        activate: true,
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
        busyLabel = "";
        render();
      }
    }
  }

  async function handleDownloadCandidate(item) {
    if (!item || !item.pageUrl || busy) return;
    installError = "";
    installResult = null;

    // Tier 1: PhaseRoot Manager sandboxed in-app picker
    if (hasTakrPicker()) {
      const res = await openTakrPicker(item.pageUrl);
      if (closed) return;
      if (res.ok && res.url) {
        await installFromDirectUrl(res.url);
      } else if (res.cancelled) {
        toast(t("takr.cancelled"));
      } else {
        installError = res.error || t("takr.open_failed");
        toast(installError);
        render();
      }
      return;
    }

    // Tier 2: Embedded iframe with official T.A.K.R. postMessage handshake
    closeIframe();
    activeIframeItem = item;
    iframeReady = false;
    iframeBlocked = false;
    render();

    handshakeTimer = setInterval(sendHandshake, 600);
    blockedTimer = setTimeout(() => {
      if (!closed && activeIframeItem && !iframeReady) {
        iframeBlocked = true;
        render();
      }
    }, 4000);
  }

  async function handleOpenBrowserFallback(item) {
    const targetUrl = (item && item.pageUrl) ? item.pageUrl : TAKR_ORIGIN + "/";
    downloadStartedAt = Date.now();
    const r = await openExternalUrl(targetUrl);
    if (!r.ok) toast(r.error || t("takr.open_failed"));
    else toast(t("takr.browser_opened_simple"));
  }

  async function handleImportLatest() {
    if (busy) return;
    busy = true;
    busyLabel = t("takr.importing");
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
        busyLabel = "";
        render();
      }
    }
  }

  function renderCandidateCard(item, isTop) {
    const meta = [
      item.manufacturer || t("takr.mfr_unknown"),
      `${t("takr.expiry")}: ${shortDate(item.nearestExpiry)}`,
      item.keyFormat ? item.keyFormat.toUpperCase() : "—",
      `DL ${item.downloadCount || 0}`,
    ].join(" · ");

    return h("div", { class: "takr-card" + (isTop ? " recommended" : "") },
      h("div", { class: "hero-row" },
        h("div", { style: "display:flex;align-items:center;gap:8px;flex-wrap:wrap" },
          h("span", { class: "mono", style: "font-weight:700;font-size:14px", text: `TAKR #${item.id}` }),
          h("span", { class: badgeClassFor(item), text: item.badge || "VALID" }),
          isTop && item.recommended ? h("span", { class: "badge badge-ok", text: t("takr.recommended") }) : null,
        ),
        h("button", {
          class: "btn btn-sm " + (isTop ? "btn-primary" : ""),
          type: "button",
          disabled: busy,
          text: busy ? (busyLabel || t("takr.importing")) : t("takr.install_btn"),
          onClick: () => handleDownloadCandidate(item),
        }),
      ),
      h("div", { class: "takr-meta", text: meta }),
      item.warning ? h("div", { class: "banner banner-warn", style: "margin-top:8px", text: item.warning }) : null,
    );
  }

  function render() {
    content.innerHTML = "";

    const headerRow = h("div", { class: "hero-row", style: "margin-bottom:6px" },
      h("div", { class: "section-sub", text: t("takr.sub") }),
      h("button", {
        class: "btn btn-sm",
        type: "button",
        disabled: loading || busy,
        text: loading ? t("common.loading") : t("common.refresh"),
        onClick: () => loadCandidates(true),
      }),
    );
    content.appendChild(headerRow);

    if (installResult) {
      content.appendChild(renderInspectionSummary(installResult.inspection, installResult.sourceFile, installResult));
    }
    if (installError) {
      content.appendChild(h("div", { class: "banner banner-danger", text: installError }));
    }

    if (activeIframeItem) {
      const frame = h("iframe", {
        class: "takr-iframe",
        src: activeIframeItem.pageUrl,
        title: `TAKR #${activeIframeItem.id}`,
      });
      frame.addEventListener("load", () => sendHandshake());
      iframeEl = frame;

      const wrap = h("div", { class: "takr-iframe-wrap" },
        h("div", { class: "hero-row", style: "margin-bottom:6px" },
          h("span", { class: "setting-title", text: t("takr.iframe_title", { id: activeIframeItem.id }) }),
          h("button", {
            class: "btn btn-sm",
            type: "button",
            text: t("takr.iframe_close"),
            onClick: () => { closeIframe(); render(); },
          }),
        ),
        frame,
        iframeBlocked ? h("div", { class: "banner banner-warn", style: "margin-top:8px;flex-direction:column;align-items:stretch" },
          h("div", { text: t("takr.iframe_blocked") }),
          h("div", { class: "chips", style: "margin-top:8px" },
            h("button", {
              class: "btn btn-sm btn-primary",
              type: "button",
              text: t("takr.step1_btn"),
              onClick: () => handleOpenBrowserFallback(activeIframeItem),
            }),
            h("button", {
              class: "btn btn-sm",
              type: "button",
              disabled: busy,
              text: t("takr.import_local_dl"),
              onClick: handleImportLatest,
            }),
          ),
        ) : null,
      );
      content.appendChild(wrap);
    }

    if (loading && !data) {
      content.appendChild(h("div", { class: "empty-state", text: t("takr.loading") }));
      return;
    }

    if (data?.rateLimited) {
      content.appendChild(h("div", { class: "banner banner-warn", text: t("takr.rate_limited") }));
    } else if (data?.stale) {
      content.appendChild(h("div", { class: "banner banner-warn", text: t("takr.stale_cache") }));
    }

    if (errorMsg && (!data?.candidates || data.candidates.length === 0)) {
      content.appendChild(h("div", { class: "banner banner-danger", text: errorMsg }));
    }

    const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
    const top = candidates[0] || null;
    if (top) {
      const hasGreen = candidates.some((c) => c.tier === 0 || c.tier === 1);
      if (!hasGreen) {
        content.appendChild(h("div", { class: "banner banner-warn", text: t("takr.no_green_banner") }));
      }
      content.appendChild(renderCandidateCard(top, true));
    } else if (!loading) {
      content.appendChild(h("div", { class: "empty-state", text: t("takr.empty") }));
    }

    if (candidates.length > 1) {
      const more = h("details", { class: "adv-card" },
        h("summary", { class: "adv-summary" },
          h("span", { class: "section-title", text: t("takr.more_candidates", { n: candidates.length - 1 }) }),
          h("span", { class: "adv-chevron", "aria-hidden": "true", text: "›" }),
        ),
        h("div", { style: "display:flex;flex-direction:column;gap:8px;margin-top:10px" },
          ...candidates.slice(1, 10).map((item) => renderCandidateCard(item, false)),
        ),
      );
      content.appendChild(more);
    }

    // Compact bottom utility bar for importing an XML already downloaded in Download/Browser
    content.appendChild(
      h("div", { class: "takr-local-bar" },
        h("button", {
          class: "btn btn-sm btn-block",
          type: "button",
          disabled: busy,
          text: busy ? (busyLabel || t("takr.importing")) : t("takr.import_local_dl"),
          onClick: handleImportLatest,
        }),
      ),
    );
  }

  render();
  loadCandidates(false);
  return { close: cleanupAndClose };
}
