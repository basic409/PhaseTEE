// Root manager transport bridge (window.ksu.exec).
export function hasBridge() {
  return !!(window.ksu && typeof window.ksu.exec === "function");
}

export function exec(cmd) {
  return new Promise((resolve) => {
    if (!hasBridge()) {
      resolve({ errno: -1, stdout: "", stderr: "no ksu bridge" });
      return;
    }
    const cb = "cb_" + Math.random().toString(36).slice(2);
    const timer = setTimeout(() => {
      if (window[cb]) {
        delete window[cb];
        resolve({ errno: -2, stdout: "", stderr: "command timeout" });
      }
    }, 45000);
    window[cb] = (errno, stdout, stderr) => {
      clearTimeout(timer);
      delete window[cb];
      resolve({ errno, stdout: stdout || "", stderr: stderr || "" });
    };
    try {
      window.ksu.exec(cmd, "{}", cb);
    } catch (e) {
      clearTimeout(timer);
      delete window[cb];
      resolve({ errno: -3, stdout: "", stderr: String(e && e.message ? e.message : e) });
    }
  });
}
