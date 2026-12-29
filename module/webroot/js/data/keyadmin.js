// Daemon transport seam (UDS client via root bridge).
import { readFile, run, writeFileAtomic, deleteFile, DIR } from "../bridge/shell.js";

const SOCK = DIR + "/admin.sock";
const HELPER = DIR + "/teesim-uds";
const TOKEN_FILE = DIR + "/admin.token";

let tokenPromise = null;
function getToken() {
  if (!tokenPromise) {
    tokenPromise = readFile(TOKEN_FILE).then((s) => (s || "").trim());
  }
  return tokenPromise;
}

function forgetToken() {
  tokenPromise = null;
}

const noAnswer = (r) => r.errno !== 0 && !(r.stdout && String(r.stdout).trim());

export async function iconDataUrl(pkg, userId) {
  if (!pkg) return null;
  const token = await getToken();
  const path = "/icon?pkg=" + encodeURIComponent(pkg) + "&user=" + encodeURIComponent(userId || 0);
  let r = await run([HELPER, SOCK, "GET", path, token, "--b64"]);
  if (noAnswer(r)) {
    forgetToken();
    r = await run([HELPER, SOCK, "GET", path, await getToken(), "--b64"]);
  }
  if (r.errno !== 0 || !r.stdout) return null;
  return "data:image/png;base64," + r.stdout.trim();
}

async function request(method, path, body) {
  let bodyFile = null;
  if (body != null) {
    bodyFile = DIR + "/req-" + Math.random().toString(36).slice(2) + ".tmp";
    await writeFileAtomic(bodyFile, String(body));
  }
  const attempt = async () => {
    const token = await getToken();
    const argv = [HELPER, SOCK, method, path, token];
    if (bodyFile) argv.push("--body-file", bodyFile);
    return run(argv);
  };
  try {
    let r = await attempt();
    if (noAnswer(r)) {
      forgetToken();
      if (method === "GET") r = await attempt();
    }
    if (noAnswer(r)) {
      throw new Error("daemon unreachable" + (r.stderr ? ": " + String(r.stderr).trim() : ""));
    }
    let data = null;
    try { data = JSON.parse(r.stdout); } catch { /* empty */ }
    const ok = data ? data.ok !== false : r.errno === 0;
    if (!ok) {
      throw new Error((data && (data.error || data.message)) || ("helper errno " + r.errno));
    }
    return data;
  } finally {
    if (bodyFile) { try { await deleteFile(bodyFile); } catch { /* ignore */ } }
  }
}

const aliasQuery = (args) => "?alias=" + encodeURIComponent((args && args.alias) || "");
const idsQuery = (args) => "?ids=" + encodeURIComponent(((args && args.ids) || []).join(","));
const nameQuery = (args) => "?name=" + encodeURIComponent((args && args.name) || "");
const logsQuery = (args) => `?after=${Number((args && args.after) || 0)}&max=${Number((args && args.max) || 500)}`;
const rkpNameQuery = (args) => "?name=" + encodeURIComponent((args && args.name) || "");
const logsWriteQuery = (args) =>
  "?dir=" + encodeURIComponent((args && args.dir) || "") +
  "&name=" + encodeURIComponent((args && args.name) || "");
const reportQuery = (args) =>
  logsWriteQuery(args) +
  ((args && args.redact === false) ? "&redact=0" : "") +
  ((args && args.mapPackages) ? "&mapPackages=1" : "");

export async function keyAdmin(action, args = {}) {
  switch (action) {
    case "status": return request("GET", "/status");
    case "list": return request("GET", "/keys");
    case "keysDb": return request("GET", "/keys/db" + (args && args.refresh ? "?refresh=1" : ""));
    case "scope": return request("GET", "/scope");
    case "packages": return request("GET", "/packages");
    case "usageClear": return request("POST", "/usage/clear");
    case "rescan": return request("POST", "/rescan");
    case "rkpList": return request("GET", "/rkp");
    case "rkpDelete": return request("POST", "/rkp/delete" + rkpNameQuery(args));
    case "rkpRestore": return request("POST", "/rkp/restore" + rkpNameQuery(args));
    case "keysDbDelete": return request("POST", "/keys/db/delete", JSON.stringify({ ids: (args && args.ids) || [] }));
    case "inspect": return request("GET", "/keys/inspect" + aliasQuery(args));
    case "delete": return request("POST", "/keys/delete" + aliasQuery(args));
    case "logs": return request("GET", "/logs" + logsQuery(args));
    case "logsWrite": return request("POST", "/logs/write" + logsWriteQuery(args), args.text);
    case "report": return request("POST", "/report" + reportQuery(args));
    case "keyboxInspect": return request("GET", "/keybox/inspect" + nameQuery(args) + (args.refresh ? "&refresh=1" : ""));
    case "keyboxDefaults": return request("GET", "/keybox/defaults" + nameQuery(args));
    case "takrCandidates": return request("GET", "/takr/candidates" + (args && args.refresh ? "?refresh=1" : ""));
    case "takrInstall": return request("POST", "/takr/install", JSON.stringify({
      url: (args && args.url) || "",
      name: (args && args.name) || "keybox.xml",
      activate: !args || args.activate !== false,
    }));
    case "takrImportDownload": return request("POST", "/takr/import-download", JSON.stringify({
      name: (args && args.name) || "keybox.xml",
      activate: !args || args.activate !== false,
      sinceMs: Number((args && args.sinceMs) || 0),
    }));
    default: throw new Error("unknown keyAdmin action: " + action);
  }
}
