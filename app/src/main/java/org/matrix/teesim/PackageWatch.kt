package org.matrix.teesim

/**
 * Package-change watcher that makes `autoIncludeNewApps` actually automatic.
 *
 * The auto-include rule folds in user apps that were installed AFTER the frozen
 * `known_packages.json` baseline. Previously the installed-app set was only re-read on daemon
 * start, a config change, or a manual WebUI rescan, so installing an app did nothing until one of
 * those happened — the feature looked inert. A broadcast receiver is not an option in this bare
 * `app_process` daemon (AMS silently drops registrations from a process without a ProcessRecord),
 * so this watcher polls the authoritative package list on a lightweight daemon thread while an
 * auto-include profile is armed.
 *
 * [beforeResolve] is called by [App.resolveAndPush] immediately before [Resolver.resolve] enumerates
 * the installed apps. It records the package set that resolve is about to see, so any install or
 * uninstall after that moment is detected on the next poll and triggers a re-resolve. Seeding
 * BEFORE the enumeration (not after the push) means a package installed in the small window
 * between enumeration and push is never silently folded into the reference set: it either was
 * included in this resolve or will be reported as a change. When no profile enables
 * auto-include the watcher does no package enumeration at all.
 */
object PackageWatch {

    /** How often the installed set is compared while auto-include is armed. */
    private const val POLL_MS = 3_000L

    @Volatile private var running = false
    @Volatile private var armed = false
    @Volatile private var lastSignature: String? = null

    /**
     * Record the package set the resolve for [cfg] is about to enumerate. Called on the resolve
     * thread, so the reference signature is in place before enumeration starts.
     */
    fun beforeResolve(cfg: ConfigStore.Config) {
        val wanted = cfg.profiles.any { it.autoIncludeNewApps }
        armed = wanted
        lastSignature = if (wanted) currentSignature() else null
        if (wanted) {
            SystemLogger.info(
                "PackageWatch: armed for auto-include (${lastSignature?.let { signatureSize(it) } ?: 0} installed package name(s))"
            )
        }
    }

    /** Start the single watcher thread; [onChange] is App.resolveAndPush. */
    fun start(onChange: () -> Unit) {
        if (running) return
        running = true
        Thread({ loop(onChange) }, "teesim-package-watch").apply {
            isDaemon = true
            start()
        }
        SystemLogger.info("PackageWatch: watcher thread started (polls every ${POLL_MS}ms while auto-include is armed)")
    }

    private fun loop(onChange: () -> Unit) {
        while (running) {
            try {
                Thread.sleep(POLL_MS)
            } catch (_: InterruptedException) {
                return
            }
            try {
                poll(onChange)
            } catch (e: Throwable) {
                SystemLogger.warning("PackageWatch: poll iteration failed: ${e.message}")
            }
        }
    }

    /**
     * One comparison. Package enumeration is skipped entirely when no profile arms auto-include.
     * An empty/partial enumeration is treated as a transient PackageManager failure, never as a
     * package removal: the previous signature stays in place and the next poll retries.
     */
    internal fun poll(onChange: () -> Unit) {
        if (!armed) return
        val sig = currentSignature() ?: return
        val prev = lastSignature
        lastSignature = sig
        if (prev == null || prev == sig) return
        val before = packagesOf(prev)
        val after = packagesOf(sig)
        val added = (after - before).sorted()
        val removed = (before - after).sorted()
        if (added.isEmpty() && removed.isEmpty()) return
        SystemLogger.info(
            "PackageWatch: installed package set changed (+${added.size} ${preview(added)}, -${removed.size} ${preview(removed)}) — re-resolving auto-include scope"
        )
        try {
            onChange()
        } catch (e: Throwable) {
            SystemLogger.warning("PackageWatch: onChange failed", e)
        }
    }

    private fun preview(names: List<String>): String =
        if (names.isEmpty()) "[]"
        else names.take(12).joinToString(prefix = "[", postfix = if (names.size > 12) ",…]" else "]")

    /** Per-user package names: user ids are kept so a work-profile install also changes the set. */
    private fun currentSignature(): String? {
        val byUser = Packages.installedPackageNamesByUser()
        if (byUser.isEmpty() || byUser.values.all { it.isEmpty() }) {
            SystemLogger.debug("PackageWatch: package enumeration empty; keeping previous reference set")
            return null
        }
        return byUser.entries
            .sortedBy { it.key }
            .joinToString("\n") { (user, names) -> user.toString() + ":" + names.sorted().joinToString(",") }
    }

    private fun packagesOf(signature: String): Set<String> {
        val out = HashSet<String>()
        for (line in signature.split('\n')) {
            val names = line.substringAfter(':', "")
            if (names.isEmpty()) continue
            for (name in names.split(',')) if (name.isNotEmpty()) out.add(name)
        }
        return out
    }

    private fun signatureSize(signature: String): Int = packagesOf(signature).size
}
