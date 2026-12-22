// Read-only device/daemon status probe.
import { keyAdmin } from "./keyadmin.js";

export async function getStatus() {
  try {
    const res = await keyAdmin("status");
    const lib = (res && res.lib) || {};
    const hook = lib.hook || "unknown";
    return {
      daemonRunning: true,
      reachable: true,
      version: (res && res.version) || "",
      hook,
      api: lib.api || "",
      hookActive: !!(hook && hook !== "unknown"),
      harvest: (res && res.harvest) || null,
    };
  } catch (e) {
    return {
      daemonRunning: false,
      reachable: false,
      version: "",
      hook: "unknown",
      api: "",
      hookActive: false,
      harvest: null,
      error: e && e.message ? e.message : String(e),
    };
  }
}
