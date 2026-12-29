// T.A.K.R. (https://keybox.kowx712.cc) online Keybox finder & one-tap importer sheet.
import { t } from "../i18n.js";
import { h, toast, openSheet } from "../ui.js";
import { keyAdmin } from "../data/keyadmin.js";
import { openExternalUrl } from "../bridge/shell.js";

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
  let errorMsg = "";
  let data = null;
  let downloadStartedAt = 0;
  let openedId = null;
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

  // Ensure backdrop click also cleans up visibility listener.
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

  async function handleOpenCandidate(item) {
    if (!item || !item.pageUrl) return;
    downloadStartedAt = Date.now();
    openedId = item.id;
    returnedFromBrowser = false;
    installError = "";
    const r = await openExternalUrl(item.pageUrl);
    if (!r.ok) {
      toast(r.error || t("takr.open_failed"));
    } else {
      toast(t("takr.browser_opened", { id: item.id }));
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

  async function handleInstallUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) {
      toast(t("takr.url_required"));
      return;
    }
    if (busy) return;
    busy = true;
    installError = "";
    installResult = null;
    render();
    try {
      const res = await keyAdmin("takrInstall", {
        url: trimmed,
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
          text: isTop ? t("takr.download_cta", { id: item.id }) : t("takr.open_item"),
          onClick: () => handleOpenCandidate(item),
        }),
      ),
      h("div", { class: "takr-meta", text: meta }),
      item.warning ? h("div", { class: "banner banner-warn", style: "margin-top:8px", text: item.warning }) : null,
    );
  }

  function render() {
    content.innerHTML = "";

    const headerRow = h("div", { class: "hero-row", style: "margin-bottom:10px" },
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

    // Highlighted post-browser import action bar
    const returnBar = h("div", { class: "takr-return-banner" + ((openedId || returnedFromBrowser) ? " active" : "") },
      h("div", { class: "setting-main" },
        h("div", {
          class: "setting-title",
          text: openedId ? t("takr.return_title_id", { id: openedId }) : t("takr.return_title"),
        }),
        h("div", { class: "setting-desc", text: t("takr.return_desc") }),
      ),
      h("button", {
        class: "btn btn-sm btn-primary",
        type: "button",
        disabled: busy,
        text: busy ? t("takr.importing") : t("takr.import_latest_btn"),
        onClick: handleImportLatest,
      }),
    );
    content.appendChild(returnBar);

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
      content.appendChild(h("div", { style: "margin-top:10px" }, renderCandidateCard(top, true)));
    } else if (!loading) {
      content.appendChild(h("div", { class: "empty-state", text: t("takr.empty") }));
    }

    if (candidates.length > 1) {
      const more = h("details", { class: "adv-card", style: "margin-top:10px" },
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

    // Secondary collapsible: paste temporary direct download URL
    const urlInput = h("input", {
      class: "input mono",
      type: "url",
      placeholder: "https://keybox.kowx712.cc/api/download/...",
    });
    const pasteBox = h("details", { class: "adv-card", style: "margin-top:10px" },
      h("summary", { class: "adv-summary" },
        h("span", { class: "section-title", text: t("takr.paste_url_title") }),
        h("span", { class: "adv-chevron", "aria-hidden": "true", text: "›" }),
      ),
      h("div", { style: "margin-top:10px;display:flex;flex-direction:column;gap:8px" },
        h("div", { class: "setting-desc", text: t("takr.paste_url_desc") }),
        urlInput,
        h("button", {
          class: "btn btn-sm btn-primary",
          type: "button",
          disabled: busy,
          text: busy ? t("takr.importing") : t("takr.install_from_url_btn"),
          onClick: () => handleInstallUrl(urlInput.value),
        }),
      ),
    );
    content.appendChild(pasteBox);
  }

  render();
  loadCandidates(false);
  return { close: cleanupAndClose };
}
