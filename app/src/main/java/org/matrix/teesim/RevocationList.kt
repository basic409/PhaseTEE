package org.matrix.teesim

import android.os.SystemClock
import java.io.File
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject

/**
 * Google's attestation certificate revocation list — the same one Play Integrity / hardware
 * attestation consults. It is published as JSON at
 * https://android.googleapis.com/attestation/status, an object under "entries" keyed by
 * lowercase-hex certificate serial number, each value carrying a "status" (REVOKED/SUSPENDED) and a
 * "reason" (KEY_COMPROMISE, SOFTWARE_FLAW, …). A keybox whose chain contains a listed serial is
 * dead: attestations it signs are rejected.
 *
 * The daemon has network, so we fetch the live list and cache it to disk (attestation_status.json),
 * serving the cached copy immediately and refreshing in the background when missing or stale.
 * Offline (or when the endpoint is blocked), lookups never stall a KeyAdmin request thread: they
 * return "unknown" until a background refresh succeeds, and failures hold off the next attempt for
 * [FAIL_BACKOFF_MS]. Only [forceRefresh] fetches synchronously.
 */
object RevocationList {

    private const val STATUS_URL = "https://android.googleapis.com/attestation/status"
    private val cacheFile = File(Const.DATA_DIR, "attestation_status.json")
    private const val TTL_MS = 12 * 60 * 60 * 1000L // refresh at most twice a day

    // How long a failed fetch suppresses the next unsolicited one. Without this, a device with no
    // cached list and no network re-attempted the fetch on every lookup. A minute is short enough
    // that the list appears promptly after connectivity returns, while background-only refresh keeps
    // KeyAdmin responsive even if every resolved IP times out.
    private const val FAIL_BACKOFF_MS = 60 * 1000L

    private val cacheLock = Any()
    private val refreshing = AtomicBoolean(false)
    private val fetching = AtomicBoolean(false)
    @Volatile private var entries: JSONObject? = null
    @Volatile private var loadedAt = 0L
    // Earliest time an unsolicited fetch may be tried again, on the MONOTONIC clock. The daemon
    // starts before the boot's time sync, so warm()'s failure is stamped with whatever the RTC
    // said, and a sync that moves the wall clock backwards would leave a wall-clock deadline
    // sitting in the future — suppressing every automatic fetch for the length of the correction.
    // [loadedAt] is wall-clock on purpose: it is compared against the cache file's mtime, which
    // outlives the process. This deadline never has to.
    @Volatile private var nextFetchAt = 0L
    // Whether the disk cache has been read at all; see [ensureEntries].
    @Volatile private var diskCacheTried = false

    /**
     * The {status, reason} for a serial, or null if not listed. Null return != "list unavailable" —
     * pair that with [available] to tell a clean cert from an unknown one.
     */
    fun status(serial: BigInteger): JSONObject? {
        val e = ensureEntries() ?: return null
        val key = serial.toString(16).lowercase()
        return e.optJSONObject(key)
    }

    /** True when we hold a revocation list (fresh or stale) to check against. */
    fun available(): Boolean = ensureEntries() != null

    /**
     * Force a fresh fetch straight from the server — bypassing the TTL and any edge cache — then
     * report availability. Backs the keybox inspector's pull-to-refresh, so a re-verify sees the
     * live list rather than a copy a CDN has been serving for hours.
     */
    fun forceRefresh(): Boolean {
        fetchNow()
        return entries != null
    }

    /** Kick a load/refresh at daemon start-up so the first inspect already has the list. */
    fun warm() {
        Thread(
                {
                    try {
                        ensureEntries()
                    } catch (e: Exception) {
                        SystemLogger.warning("RevocationList: warm failed", e)
                    }
                },
                "teesim-revocation-warm",
            )
            .apply {
                isDaemon = true
                start()
            }
    }

    private fun ensureEntries(): JSONObject? {
        val now = System.currentTimeMillis()
        entries?.let { if (now - loadedAt < TTL_MS) return it }

        // Nothing in memory yet — try the disk cache once under cacheLock, adopting its file
        // mtime as the fetch time. A cache that fails to parse leaves entries null, so the read
        // and its warning do not repeat on every lookup; a successful fetch rewrites the file and
        // fills entries, retiring this branch.
        synchronized(cacheLock) {
            if (entries == null && !diskCacheTried && cacheFile.isFile) {
                diskCacheTried = true
                try {
                    val parsed = JSONObject(cacheFile.readText()).getJSONObject("entries")
                    entries = parsed
                    loadedAt = cacheFile.lastModified()
                    SystemLogger.info("RevocationList: loaded ${parsed.length()} entries from cache")
                } catch (e: Exception) {
                    SystemLogger.warning("RevocationList: bad cache, ignoring", e)
                }
            }
        }

        val have = entries
        val fresh = have != null && System.currentTimeMillis() - loadedAt < TTL_MS
        if (!fresh) {
            // Never block a KeyAdmin request thread on HTTP: android.googleapis.com retries every
            // resolved IP sequentially (8s * N IPs = 64s+ observed on-device), exceeding the host's
            // prctl timeout. Refresh asynchronously and return cached/null ("unknown") immediately.
            refreshAsync()
        }
        return entries
    }

    /** Fetch synchronously and adopt the result; leaves any existing copy on failure. */
    private fun fetchNow() {
        if (!fetching.compareAndSet(false, true)) return
        try {
            // A unique query defeats any edge/CDN cache — Google serves this list with a one-day
            // max-age, so a plain GET can return a copy hours stale (a real Age header seen in the
            // wild). We want the live list here, and the disk copy is our own caching layer.
            val raw = httpGet("$STATUS_URL?ts=${System.currentTimeMillis()}")
            val parsed = JSONObject(raw).getJSONObject("entries")
            entries = parsed
            loadedAt = System.currentTimeMillis()
            nextFetchAt = 0L
            try {
                cacheFile.parentFile?.mkdirs()
                cacheFile.writeText(raw)
            } catch (e: Exception) {
                SystemLogger.warning("RevocationList: could not write cache", e)
            }
            SystemLogger.info("RevocationList: fetched ${parsed.length()} entries from $STATUS_URL")
        } catch (e: Exception) {
            nextFetchAt = SystemClock.elapsedRealtime() + FAIL_BACKOFF_MS
            SystemLogger.warning("RevocationList: fetch failed (offline?)", e)
        } finally {
            fetching.set(false)
        }
    }

    private fun refreshAsync() {
        // The backoff covers missing-cache and stale-cache paths alike so an unreachable endpoint
        // does not churn background threads and sockets on every lookup.
        if (SystemClock.elapsedRealtime() < nextFetchAt) return
        if (!refreshing.compareAndSet(false, true)) return
        Thread(
                {
                    try {
                        fetchNow()
                    } finally {
                        refreshing.set(false)
                    }
                },
                "teesim-revocation-refresh",
            )
            .apply {
                isDaemon = true
                start()
            }
    }

    private fun httpGet(url: String): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 8000
        c.readTimeout = 8000
        c.instanceFollowRedirects = true
        c.useCaches = false
        c.setRequestProperty("Accept", "application/json")
        c.setRequestProperty("Cache-Control", "no-cache")
        c.setRequestProperty("Pragma", "no-cache")
        c.setRequestProperty("User-Agent", "TEESimulator")
        c.inputStream.use {
            return it.readBytes().toString(Charsets.UTF_8)
        }
    }
}
