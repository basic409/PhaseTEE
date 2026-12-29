// Single shell command assembly boundary with POSIX quoting and atomic file write.
import { exec } from "./ksu.js";

export const DIR = "/data/adb/teesim";
export const CONFIG = DIR + "/config.json";
export const HARVEST = DIR + "/harvested.json";
export const OVERRIDES = DIR + "/overrides.json";

const q = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

export function run(argv) {
  return exec(argv.map(q).join(" "));
}

export async function readFile(path) {
  return (await run(["cat", path])).stdout;
}

export async function listXml(dir) {
  const r = await run(["sh", "-c", "ls -1 " + q(dir) + "/*.xml 2>/dev/null"]);
  return r.stdout
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => p.split("/").pop());
}

export async function writeFileAtomic(path, text) {
  const b64 = btoa(unescape(encodeURIComponent(text)));
  const rand = Math.random().toString(36).slice(2);
  const marker = "TEESIM_EOF_" + rand;
  const tmp = DIR + "/.write.tmp." + rand;
  const script =
    "mkdir -p " + q(DIR) + " && " +
    "base64 -d > " + q(tmp) + " <<'" + marker + "' && " +
    "mv -f " + q(tmp) + " " + q(path) + " && chmod 0600 " + q(path) + "\n" +
    b64 + "\n" + marker + "\n";
  const r = await exec(script);
  return r.errno === 0 ? { ok: true } : { ok: false, error: r.stderr || "write failed" };
}

export async function renameFile(from, to) {
  const r = await run(["mv", from, to]);
  return r.errno === 0 ? { ok: true } : { ok: false, error: r.stderr || "rename failed" };
}

export async function deleteFile(path) {
  const r = await run(["rm", "-f", path]);
  return r.errno === 0 ? { ok: true } : { ok: false, error: r.stderr || "delete failed" };
}

export async function getProp(name) {
  return (await run(["getprop", name])).stdout.trim();
}

export async function setProp(name, value) {
  const attempts = [
    ["resetprop", name, value],
    ["magisk", "resetprop", name, value],
    ["setprop", name, value],
  ];
  let last = "";
  for (const argv of attempts) {
    const r = await run(argv);
    if (r.errno === 0) return { ok: true };
    last = r.stderr || ("exit " + r.errno);
  }
  return { ok: false, error: last || "no working resetprop/setprop" };
}

const TAKR_PAGE_RE = /^https:\/\/keybox\.kowx712\.cc(\/[^\s"'<>]*)?$/;

export async function openExternalUrl(url) {
  const target = String(url || "").trim();
  if (!TAKR_PAGE_RE.test(target)) {
    return { ok: false, error: "blocked untrusted external URL" };
  }
  const r = await run(["am", "start", "-a", "android.intent.action.VIEW", "-d", target]);
  return r.errno === 0 ? { ok: true } : { ok: false, error: r.stderr || ("exit " + r.errno) };
}
