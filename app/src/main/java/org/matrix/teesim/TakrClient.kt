package org.matrix.teesim

import android.system.Os
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Client for the public T.A.K.R. keybox repository (https://keybox.kowx712.cc).
 *
 * Fetches the catalog sorted by status, probes /rkp metadata for valid RKP entries with pacing and
 * permanent per-ID caching, and ranks candidates with RKP vb_state=green strictly first.
 *
 * Downloads on T.A.K.R. are protected by a human-verified Cloudflare Turnstile token, so this
 * client never attempts to solve or bypass the challenge. Instead it provides:
 * - Ranked candidates with deep-link page URLs for browser verification
 * - One-tap import of the latest downloaded XML from /storage/emulated/0/Download
 * - Direct install from a user-pasted temporary https://keybox.kowx712.cc/api/download/... URL
 */
object TakrClient {

    const val BASE_URL = "https://keybox.kowx712.cc"
    private const val HOST = "keybox.kowx712.cc"
    private const val LIST_LIMIT = 25
    private const val LIST_TTL_MS = 10 * 60 * 1000L
    private const val MAX_XML_BYTES = 128 * 1024
    private const val MAX_UNCACHED_RKP_PER_CALL = 8
    private const val RKP_PACE_MS = 650L
    private const val MAX_SCAN_DEPTH = 4
    private const val MAX_SCAN_FILES = 2000
    private const val MAX_INSPECT_CANDIDATES = 40
    private const val CONNECT_TIMEOUT_MS = 8000
    private const val READ_TIMEOUT_MS = 10000
    private const val USER_AGENT = "PhaseTEE-TAKR/1.0"
    private val NAME_RE = Regex("^[A-Za-z0-9._-]+\\.xml$")
    private val PAREN_REV_RE = Regex("^\\s*(.+?)\\s*[(\\[（【]\\s*(\\d+)\\s*[)\\]）】]\\s*$")
    private val SEP_REV_RE = Regex("^\\s*(.+?)[-_](\\d{1,3})\\s*$")

    private val cacheLock = Any()

    private class HttpResult(val code: Int, val body: ByteArray, val location: String?)

    private fun loadCacheLocked(): JSONObject {
        val f = Const.takrCacheFile
        if (!f.isFile) return emptyCache()
        return try {
            val obj = JSONObject(f.readText(Charsets.UTF_8))
            if (!obj.has("list") || obj.optJSONArray("list") == null) obj.put("list", JSONArray())
            if (!obj.has("rkpById") || obj.optJSONObject("rkpById") == null) {
                obj.put("rkpById", JSONObject())
            }
            obj
        } catch (_: Exception) {
            emptyCache()
        }
    }

    private fun emptyCache(): JSONObject =
        JSONObject()
            .put("listFetchedAtMs", 0L)
            .put("list", JSONArray())
            .put("rkpById", JSONObject())

    private fun saveCacheLocked(cache: JSONObject) {
        try {
            val target = Const.takrCacheFile
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, ".takr_cache_${UUID.randomUUID()}.tmp")
            tmp.writeText(cache.toString(), Charsets.UTF_8)
            if (!tmp.renameTo(target)) {
                target.writeText(cache.toString(), Charsets.UTF_8)
                tmp.delete()
            }
            runCatching { Os.chmod(target.absolutePath, /* 0600 */ 384) }
        } catch (e: Exception) {
            SystemLogger.warning("TakrClient: failed to save cache", e)
        }
    }

    private fun httpGet(url: String, maxBytes: Int, allowRedirects: Boolean): HttpResult {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = "GET"
            conn.connectTimeout = CONNECT_TIMEOUT_MS
            conn.readTimeout = READ_TIMEOUT_MS
            conn.instanceFollowRedirects = allowRedirects
            conn.useCaches = false
            conn.setRequestProperty("Accept", "application/json, application/xml, text/xml, */*")
            conn.setRequestProperty("User-Agent", USER_AGENT)
            val code = conn.responseCode
            val loc = conn.getHeaderField("Location")
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val buf = ByteArrayOutputStream()
            if (stream != null) {
                stream.use { input ->
                    val chunk = ByteArray(4096)
                    var total = 0
                    while (true) {
                        val n = input.read(chunk)
                        if (n < 0) break
                        total += n
                        if (total > maxBytes) {
                            throw IllegalStateException("response exceeds $maxBytes bytes")
                        }
                        buf.write(chunk, 0, n)
                    }
                }
            }
            return HttpResult(code, buf.toByteArray(), loc)
        } finally {
            conn.disconnect()
        }
    }

    fun candidates(refresh: Boolean = false): JSONObject {
        val now = System.currentTimeMillis()
        var cachedAtMs: Long
        var listArr: JSONArray
        var rkpById: JSONObject
        var rateLimited = false
        var stale = false
        var errorMsg = ""

        synchronized(cacheLock) {
            val cache = loadCacheLocked()
            cachedAtMs = cache.optLong("listFetchedAtMs", 0L)
            listArr = cache.optJSONArray("list") ?: JSONArray()
            rkpById = cache.optJSONObject("rkpById") ?: JSONObject()
        }

        val listExpired = listArr.length() == 0 || (now - cachedAtMs) >= LIST_TTL_MS
        if (refresh || listExpired) {
            try {
                val res =
                    httpGet(
                        "$BASE_URL/api/keyboxes?sort=status&page=1&limit=$LIST_LIMIT",
                        maxBytes = 512 * 1024,
                        allowRedirects = false,
                    )
                when (res.code) {
                    200 -> {
                        val parsed = JSONObject(res.body.toString(Charsets.UTF_8))
                        val newList = parsed.optJSONArray("keyboxes") ?: JSONArray()
                        listArr = newList
                        cachedAtMs = now
                    }
                    429 -> {
                        rateLimited = true
                        errorMsg = "rate limited (HTTP 429)"
                        stale = listArr.length() > 0
                    }
                    else -> {
                        errorMsg = "HTTP ${res.code}"
                        stale = listArr.length() > 0
                    }
                }
            } catch (e: Exception) {
                errorMsg = e.message ?: "network error"
                stale = listArr.length() > 0
                SystemLogger.warning("TakrClient: list fetch failed: $errorMsg")
            }
        }

        var probed = 0
        for (i in 0 until listArr.length()) {
            if (probed >= MAX_UNCACHED_RKP_PER_CALL || rateLimited) break
            val item = listArr.optJSONObject(i) ?: continue
            if (!item.optString("status").equals("valid", ignoreCase = true)) continue
            if (item.has("display") && !item.optBoolean("display", true)) continue
            if (!item.optBoolean("is_rkp", false)) continue
            val idStr = item.optInt("id", -1).takeIf { it > 0 }?.toString() ?: continue
            if (rkpById.has(idStr)) continue
            if (probed > 0) {
                try {
                    Thread.sleep(RKP_PACE_MS)
                } catch (_: InterruptedException) {
                    break
                }
            }
            try {
                val res =
                    httpGet(
                        "$BASE_URL/api/keyboxes/$idStr/rkp",
                        maxBytes = 256 * 1024,
                        allowRedirects = false,
                    )
                when (res.code) {
                    200 -> {
                        val parsed = JSONObject(res.body.toString(Charsets.UTF_8))
                        rkpById.put(idStr, parsed)
                        probed++
                    }
                    429 -> {
                        rateLimited = true
                        errorMsg = "rate limited (HTTP 429)"
                        break
                    }
                    else -> {
                        probed++
                        errorMsg = "RKP HTTP ${res.code} for id=$idStr"
                    }
                }
            } catch (e: Exception) {
                probed++
                errorMsg = e.message ?: "RKP fetch error"
            }
        }

        synchronized(cacheLock) {
            val cache =
                JSONObject()
                    .put("listFetchedAtMs", cachedAtMs)
                    .put("list", listArr)
                    .put("rkpById", rkpById)
            saveCacheLocked(cache)
        }

        val ranked = rankCandidates(listArr, rkpById)
        val recommended =
            if (ranked.length() > 0 && ranked.getJSONObject(0).optBoolean("recommended", false)) {
                ranked.getJSONObject(0)
            } else {
                JSONObject.NULL
            }

        val out =
            JSONObject()
                .put("ok", true)
                .put("source", BASE_URL)
                .put("cachedAtMs", cachedAtMs)
                .put("rateLimited", rateLimited)
                .put("stale", stale)
                .put("totalValid", ranked.length())
                .put("candidates", ranked)
                .put("recommended", recommended)
        if (errorMsg.isNotEmpty()) out.put("error", errorMsg)
        return out
    }

    private data class RankedEntry(
        val json: JSONObject,
        val tier: Int,
        val isHardware: Boolean,
        val hasEntity: Boolean,
        val nearestExpiry: String,
        val systemPatchLevel: Int,
        val createdAt: String,
        val downloadCount: Int,
        val id: Int,
    )

    private fun rankCandidates(listArr: JSONArray, rkpById: JSONObject): JSONArray {
        val entries = ArrayList<RankedEntry>()
        for (i in 0 until listArr.length()) {
            val raw = listArr.optJSONObject(i) ?: continue
            if (!raw.optString("status").equals("valid", ignoreCase = true)) continue
            if (raw.has("display") && !raw.optBoolean("display", true)) continue
            val id = raw.optInt("id", -1)
            if (id <= 0) continue

            val isRkp = raw.optBoolean("is_rkp", false)
            val rootType = raw.optString("root_type", "").trim().lowercase()
            val isHw = rootType == "hardware"
            val rkp = rkpById.optJSONObject(id.toString())
            val pi = rkp?.optJSONObject("provisioning_info")
            val cbor = rkp?.optJSONObject("cbor")

            val vbState =
                (pi?.optString("vb_state", "")?.takeIf { it.isNotBlank() }
                        ?: cbor?.optString("8", "") ?: "")
                    .trim()
                    .lowercase()
            val manufacturer =
                (rkp?.optString("manufacturer", "")?.takeIf { it.isNotBlank() }
                        ?: cbor?.optString("3", "") ?: "")
                    .trim()
            val entity =
                (pi?.optString("validated_attested_entity", "")?.takeIf { it.isNotBlank() }
                        ?: cbor?.optString("4", "") ?: "")
                    .trim()
            val hasEntity = entity.isNotEmpty()
            val isLost =
                when {
                    pi != null && pi.has("is_lost_device") -> pi.optBoolean("is_lost_device", false)
                    cbor != null && cbor.has("6") -> cbor.optBoolean("6", false)
                    else -> false
                }
            val patchLevel =
                when {
                    pi != null && pi.has("system_patch_level") ->
                        pi.optInt("system_patch_level", 0)
                    cbor != null && cbor.has("7") -> cbor.optInt("7", 0)
                    else -> 0
                }

            val tier: Int
            val badge: String
            var warning = ""
            when {
                isRkp && vbState == "green" && !isLost && hasEntity && isHw -> {
                    tier = 0
                    badge = "RKP GREEN"
                }
                isRkp && vbState == "green" && !isLost -> {
                    tier = 1
                    badge = "RKP GREEN"
                    warning =
                        if (!hasEntity) "RKP green keybox lacks validated_attested_entity (key 4)"
                        else "root_type=${rootType.ifEmpty { "unknown" }}"
                }
                !isRkp && isHw -> {
                    tier = 2
                    badge = "FACTORY"
                }
                isRkp -> {
                    tier = 3
                    when {
                        isLost -> {
                            badge = "RKP LOST"
                            warning = "Device marked lost in RKP provisioningInfo"
                        }
                        vbState.isNotEmpty() -> {
                            badge = "RKP ${vbState.uppercase()}"
                            warning = "RKP vb_state=$vbState (not green)"
                        }
                        else -> {
                            badge = "RKP UNKNOWN"
                            warning = "RKP metadata not fetched or missing vb_state"
                        }
                    }
                }
                else -> {
                    tier = 3
                    badge = "OTHER"
                    warning = "root_type=${rootType.ifEmpty { "unknown" }}"
                }
            }

            val nearestExpiry = raw.optString("nearest_expiry", "")
            val createdAt = raw.optString("created_at", "")
            val downloadCount = raw.optInt("download_count", 0)

            val json =
                JSONObject()
                    .put("id", id)
                    .put("status", "valid")
                    .put("tier", tier)
                    .put("badge", badge)
                    .put("recommended", false)
                    .put("isRkp", isRkp)
                    .put("rootType", rootType)
                    .put("keyFormat", raw.optString("key_format", ""))
                    .put("certCount", raw.optInt("cert_count", 0))
                    .put("nearestExpiry", nearestExpiry)
                    .put("createdAt", createdAt)
                    .put("downloadCount", downloadCount)
                    .put("vbState", vbState)
                    .put("hasEntity", hasEntity)
                    .put("isLostDevice", isLost)
                    .put("manufacturer", manufacturer)
                    .put("systemPatchLevel", patchLevel)
                    .put("warning", warning)
                    .put("pageUrl", "$BASE_URL/?id=$id")

            entries.add(
                RankedEntry(
                    json = json,
                    tier = tier,
                    isHardware = isHw,
                    hasEntity = hasEntity,
                    nearestExpiry = nearestExpiry,
                    systemPatchLevel = patchLevel,
                    createdAt = createdAt,
                    downloadCount = downloadCount,
                    id = id,
                )
            )
        }

        entries.sortWith { a, b ->
            if (a.tier != b.tier) return@sortWith a.tier.compareTo(b.tier)
            if (a.isHardware != b.isHardware) return@sortWith b.isHardware.compareTo(a.isHardware)
            if (a.hasEntity != b.hasEntity) return@sortWith b.hasEntity.compareTo(a.hasEntity)
            val expCmp = b.nearestExpiry.compareTo(a.nearestExpiry)
            if (expCmp != 0) return@sortWith expCmp
            if (a.systemPatchLevel != b.systemPatchLevel) {
                return@sortWith b.systemPatchLevel.compareTo(a.systemPatchLevel)
            }
            val createdCmp = b.createdAt.compareTo(a.createdAt)
            if (createdCmp != 0) return@sortWith createdCmp
            if (a.downloadCount != b.downloadCount) {
                return@sortWith b.downloadCount.compareTo(a.downloadCount)
            }
            b.id.compareTo(a.id)
        }

        val out = JSONArray()
        for (i in entries.indices) {
            val obj = entries[i].json
            if (i == 0 && entries[i].tier <= 2) {
                obj.put("recommended", true)
            }
            out.put(obj)
        }
        return out
    }

    fun validateTakrDownloadUrl(rawUrl: String): URI? {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return null
        return try {
            val uri = URI(trimmed)
            val scheme = uri.scheme?.lowercase() ?: return null
            val host = uri.host?.lowercase() ?: return null
            val path = uri.path ?: return null
            if (scheme != "https") return null
            if (uri.userInfo != null) return null
            if (host != HOST) return null
            if (uri.port != -1 && uri.port != 443) return null
            val lowerPath = path.lowercase()
            if (
                !lowerPath.startsWith("/api/download/") &&
                    !lowerPath.startsWith("/download/") &&
                    !lowerPath.startsWith("/d/") &&
                    !lowerPath.endsWith(".xml")
            ) return null
            uri
        } catch (_: Exception) {
            null
        }
    }

    fun installFromUrl(
        rawUrl: String,
        targetName: String = "keybox.xml",
        activate: Boolean = true,
    ): JSONObject {
        var currentUri =
            validateTakrDownloadUrl(rawUrl)
                ?: return fail("Invalid T.A.K.R. download URL (must be https://$HOST/api/download/...)")
        return try {
            var res: HttpResult? = null
            for (hop in 0 until 4) {
                val r = httpGet(currentUri.toString(), maxBytes = MAX_XML_BYTES, allowRedirects = false)
                if (r.code in 301..308 && !r.location.isNullOrBlank()) {
                    val resolved = currentUri.resolve(r.location).toString()
                    currentUri =
                        validateTakrDownloadUrl(resolved)
                            ?: return fail("Blocked redirect to untrusted URL")
                    continue
                }
                res = r
                break
            }
            if (res == null) return fail("Too many redirects")
            if (res.code != 200) return fail("Download failed with HTTP ${res.code}")
            installValidatedXml(res.body, targetName, activate)
        } catch (e: Exception) {
            fail(e.message ?: "download failed")
        }
    }

    private data class LocalCandidate(
        val file: File,
        val displayPath: String,
        val baseName: String,
        val revision: Int,
        val lastModified: Long,
        val isRecent: Boolean,
    )

    private data class UsabilityVerdict(
        val usable: Boolean,
        val tier: Int,
        val usableKeyCount: Int,
        val nearestExpiryMs: Long,
        val reason: String,
    )

    private data class EvaluatedCandidate(
        val local: LocalCandidate,
        val inspection: JSONObject,
        val verdict: UsabilityVerdict,
    )

    fun parseFilenameVersion(fileName: String): Pair<String, Int> {
        val stem = fileName.trim().let {
            if (it.lowercase().endsWith(".xml")) it.substring(0, it.length - 4) else it
        }
        PAREN_REV_RE.matchEntire(stem)?.let { m ->
            val base = m.groupValues[1].trim().lowercase()
            val rev = m.groupValues[2].toIntOrNull() ?: 0
            if (base.isNotEmpty()) return base to rev
        }
        SEP_REV_RE.matchEntire(stem)?.let { m ->
            val base = m.groupValues[1].trim().lowercase()
            val rev = m.groupValues[2].toIntOrNull() ?: 0
            if (base.contains("keybox") && rev in 1..999) {
                return base to rev
            }
        }
        return stem.trim().lowercase() to 0
    }

    private fun containsKeyboxXml(text: String): Boolean =
        text.contains("<AndroidAttestation", ignoreCase = true) ||
            text.contains("<Keybox", ignoreCase = true)

    private fun scanDownloadRoots(sinceMs: Long): List<LocalCandidate> {
        val rootPaths =
            listOf(
                "/storage/emulated/0/Download",
                "/sdcard/Download",
                "/storage/emulated/0/Browser",
                "/storage/emulated/0/UCDownloads",
                "/storage/emulated/0/Quark/Download",
            )
        val visitedDirs = HashSet<String>()
        val seenFiles = HashSet<String>()
        val candidates = ArrayList<LocalCandidate>()
        var scannedEntries = 0

        fun walk(dir: File, rootLabel: String, relPrefix: String, depth: Int) {
            if (depth > MAX_SCAN_DEPTH || scannedEntries >= MAX_SCAN_FILES) return
            val canonDir = runCatching { dir.canonicalPath }.getOrNull() ?: return
            if (!dir.isDirectory || !visitedDirs.add(canonDir)) return
            val entries = dir.listFiles() ?: return
            for (entry in entries) {
                if (scannedEntries >= MAX_SCAN_FILES) break
                scannedEntries++
                val name = entry.name
                if (name.startsWith(".")) continue
                val rel = if (relPrefix.isEmpty()) name else "$relPrefix/$name"
                if (entry.isDirectory) {
                    walk(entry, rootLabel, rel, depth + 1)
                    continue
                }
                if (!entry.isFile) continue
                if (!name.lowercase().endsWith(".xml")) continue
                if (entry.length() !in 64L..MAX_XML_BYTES.toLong()) continue
                val canonFile = runCatching { entry.canonicalPath }.getOrNull() ?: continue
                if (!seenFiles.add(canonFile)) continue
                val content = runCatching { entry.readText(Charsets.UTF_8) }.getOrNull() ?: continue
                if (!containsKeyboxXml(content)) continue
                val (baseName, revision) = parseFilenameVersion(name)
                val mtime = entry.lastModified()
                val displayPath = if (rootLabel.isEmpty()) rel else "$rootLabel/$rel"
                candidates.add(
                    LocalCandidate(
                        file = entry,
                        displayPath = displayPath,
                        baseName = baseName,
                        revision = revision,
                        lastModified = mtime,
                        isRecent = sinceMs > 0L && mtime >= sinceMs,
                    )
                )
            }
        }

        for (p in rootPaths) {
            val root = File(p)
            if (!root.isDirectory) continue
            val rootLabel = if (p.endsWith("/Download")) "" else root.name
            walk(root, rootLabel, "", 0)
        }
        return candidates
    }

    private fun compareRecencyAndRevision(a: LocalCandidate, b: LocalCandidate): Int {
        if (a.isRecent != b.isRecent) return b.isRecent.compareTo(a.isRecent)
        if (a.baseName == b.baseName && kotlin.math.abs(a.lastModified - b.lastModified) <= 5000L) {
            if (a.revision != b.revision) return b.revision.compareTo(a.revision)
        }
        if (a.lastModified != b.lastModified) return b.lastModified.compareTo(a.lastModified)
        return b.revision.compareTo(a.revision)
    }

    private fun evaluateInspection(inspection: JSONObject): UsabilityVerdict {
        if (!inspection.optBoolean("ok", false)) {
            return UsabilityVerdict(false, 9, 0, 0L, "invalid")
        }
        val keys = inspection.optJSONArray("keys")
        if (keys == null || keys.length() == 0) {
            return UsabilityVerdict(false, 9, 0, 0L, "invalid")
        }

        var usableKeys = 0
        var bestExpiry = 0L
        var sawRevoked = false
        var sawExpired = false
        var sawNonGoogle = false

        for (i in 0 until keys.length()) {
            val k = keys.optJSONObject(i) ?: continue
            if (k.has("algorithmRecognized") && !k.optBoolean("algorithmRecognized", true)) continue
            if (!k.optBoolean("privateKeyPresent", false)) continue
            val pk = k.optJSONObject("privateKey")
            if (pk != null) {
                if (pk.has("error") && pk.optString("error", "").isNotBlank()) continue
                if (pk.has("algorithmAgrees") && !pk.optBoolean("algorithmAgrees", true)) continue
                if (pk.has("matchesLeaf") && !pk.optBoolean("matchesLeaf", true)) continue
            }
            if (!k.optBoolean("chainVerified", false)) continue
            if (k.optBoolean("revoked", false)) {
                sawRevoked = true
                continue
            }
            if (!k.optBoolean("googleSigned", false)) {
                sawNonGoogle = true
                continue
            }
            val certs = k.optJSONArray("certs")
            var badValidity = false
            var minNotAfter = Long.MAX_VALUE
            if (certs != null) {
                for (j in 0 until certs.length()) {
                    val c = certs.optJSONObject(j) ?: continue
                    if (c.optBoolean("expired", false) || c.optBoolean("notYetValid", false)) {
                        badValidity = true
                        break
                    }
                    val notAfter = c.optLong("notAfter", 0L)
                    if (notAfter > 0L && notAfter < minNotAfter) minNotAfter = notAfter
                }
            }
            if (badValidity) {
                sawExpired = true
                continue
            }
            usableKeys++
            val exp = if (minNotAfter == Long.MAX_VALUE) 0L else minNotAfter
            if (exp > bestExpiry) bestExpiry = exp
        }

        if (usableKeys == 0) {
            val reason =
                when {
                    sawRevoked -> "revoked"
                    sawExpired -> "expired"
                    sawNonGoogle -> "nonGoogle"
                    else -> "invalid"
                }
            return UsabilityVerdict(false, 9, 0, 0L, reason)
        }

        val isRkp = inspection.optBoolean("provisioningIsRkp", false)
        val hasEntity = inspection.optBoolean("provisioningHasEntity", false)
        val vbState = inspection.optString("provisioningVerifiedBootState", "").trim().lowercase()
        val tier =
            when {
                isRkp && vbState == "green" && hasEntity -> 0
                isRkp && vbState == "green" -> 1
                !isRkp -> 2
                else -> 3
            }
        return UsabilityVerdict(true, tier, usableKeys, bestExpiry, "ok")
    }

    fun importLatestDownloaded(
        targetName: String = "keybox.xml",
        activate: Boolean = true,
        sinceMs: Long = 0L,
    ): JSONObject {
        val discovered = scanDownloadRoots(sinceMs)
        if (discovered.isEmpty()) {
            return fail("No keybox XML found in Download or browser subfolders")
        }

        val preSorted = discovered.sortedWith { a, b -> compareRecencyAndRevision(a, b) }
        val toInspect = preSorted.take(MAX_INSPECT_CANDIDATES)
        val usableList = ArrayList<EvaluatedCandidate>()
        var revokedCount = 0
        var expiredCount = 0
        var nonGoogleCount = 0
        var invalidCount = 0

        for (cand in toInspect) {
            val inspection = KeyboxInspector.inspectFile(cand.file, forceRefresh = false, displayName = cand.displayPath)
            val verdict = evaluateInspection(inspection)
            if (verdict.usable) {
                usableList.add(EvaluatedCandidate(cand, inspection, verdict))
            } else {
                when (verdict.reason) {
                    "revoked" -> revokedCount++
                    "expired" -> expiredCount++
                    "nonGoogle" -> nonGoogleCount++
                    else -> invalidCount++
                }
            }
        }

        if (usableList.isEmpty()) {
            return fail(
                "Scanned ${toInspect.size} keybox XML(s), none usable " +
                    "(revoked: $revokedCount, expired: $expiredCount, non-Google: $nonGoogleCount, invalid: $invalidCount)"
            )
        }

        usableList.sortWith { a, b ->
            if (a.verdict.tier != b.verdict.tier) return@sortWith a.verdict.tier.compareTo(b.verdict.tier)
            val recCmp = compareRecencyAndRevision(a.local, b.local)
            if (recCmp != 0) return@sortWith recCmp
            if (a.verdict.nearestExpiryMs != b.verdict.nearestExpiryMs) {
                return@sortWith b.verdict.nearestExpiryMs.compareTo(a.verdict.nearestExpiryMs)
            }
            b.verdict.usableKeyCount.compareTo(a.verdict.usableKeyCount)
        }

        val chosen = usableList.first()
        val result =
            installValidatedXml(
                chosen.local.file.readBytes(),
                targetName,
                activate,
                precomputedInspection = chosen.inspection,
            )
        if (result.optBoolean("ok", false)) {
            result.put("sourceFile", chosen.local.displayPath)
            result.put("scannedCount", toInspect.size)
            result.put("usableCount", usableList.size)
            result.put("skippedCount", toInspect.size - usableList.size)
        }
        return result
    }

    private fun safeKeyboxName(raw: String): String {
        val name = raw.trim().substringAfterLast('/').substringAfterLast('\\')
        if (name.isEmpty() || name.contains("..") || !NAME_RE.matches(name)) return "keybox.xml"
        return name
    }

    private fun installValidatedXml(
        bytes: ByteArray,
        rawTargetName: String,
        activate: Boolean,
        precomputedInspection: JSONObject? = null,
    ): JSONObject {
        if (bytes.size > MAX_XML_BYTES) {
            return fail("Keybox XML exceeds max size ($MAX_XML_BYTES bytes)")
        }
        val text =
            try {
                String(bytes, Charsets.UTF_8)
            } catch (_: Exception) {
                return fail("Keybox file is not valid UTF-8")
            }
        if (!containsKeyboxXml(text)) {
            return fail("XML must contain <AndroidAttestation> or <Keybox>")
        }

        val safeName = safeKeyboxName(rawTargetName)
        val dir = File(Const.DATA_DIR)
        dir.mkdirs()
        val tmp = File(dir, ".takr-verify-${UUID.randomUUID()}.xml")
        try {
            tmp.writeBytes(bytes)
            val inspection =
                precomputedInspection ?: KeyboxInspector.inspectFile(tmp, forceRefresh = false, displayName = safeName)
            val verdict = evaluateInspection(inspection)
            if (!verdict.usable) {
                tmp.delete()
                val err =
                    if (!inspection.optBoolean("ok", false)) {
                        inspection.optString("error", "Invalid keybox XML")
                    } else {
                        "Keybox is unusable (${verdict.reason})"
                    }
                return fail("Keybox verification failed: $err")
            }
            val dest = File(dir, safeName)
            if (!tmp.renameTo(dest)) {
                dest.writeBytes(bytes)
                tmp.delete()
            }
            runCatching { Os.chmod(dest.absolutePath, /* 0600 */ 384) }

            var activated = false
            var rescanUids = -1
            if (activate) {
                activated = activateKeyboxInConfig(safeName)
                rescanUids = KeyAdmin.onRescan?.invoke() ?: -1
            }

            return JSONObject()
                .put("ok", true)
                .put("name", safeName)
                .put("activated", activated)
                .put("rescanUids", rescanUids)
                .put("inspection", inspection)
        } catch (e: Exception) {
            tmp.delete()
            return fail(e.message ?: "install failed")
        }
    }

    private fun activateKeyboxInConfig(keyboxName: String): Boolean {
        return try {
            val cfgFile = Const.configFile
            val root =
                if (cfgFile.isFile) {
                    JSONObject(cfgFile.readText(Charsets.UTF_8))
                } else {
                    JSONObject().put("version", 1).put("profiles", JSONObject())
                }
            if (root.optInt("version", 0) != 1) root.put("version", 1)
            val profiles = root.optJSONObject("profiles") ?: JSONObject().also { root.put("profiles", it) }
            val defaultP =
                profiles.optJSONObject("default")
                    ?: JSONObject()
                        .put("mode", "patch")
                        .put(
                            "patchLevel",
                            JSONObject()
                                .put("system", "system_property")
                                .put("vendor", "system_property")
                                .put("boot", "system_property"),
                        )
                        .put(
                            "apps",
                            JSONArray()
                                .put("com.google.android.gms")
                                .put("com.android.vending")
                                .put("io.github.vvb2060.keyattestation"),
                        )
                        .also { profiles.put("default", it) }
            defaultP.put("keybox", keyboxName)

            cfgFile.parentFile?.mkdirs()
            val tmp = File(cfgFile.parentFile, ".config-${UUID.randomUUID()}.tmp")
            val serialized = root.toString(2) + "\n"
            tmp.writeText(serialized, Charsets.UTF_8)
            if (!tmp.renameTo(cfgFile)) {
                cfgFile.writeText(serialized, Charsets.UTF_8)
                tmp.delete()
            }
            runCatching { Os.chmod(cfgFile.absolutePath, /* 0600 */ 384) }
            true
        } catch (e: Exception) {
            SystemLogger.warning("TakrClient: failed to activate keybox in config.json", e)
            false
        }
    }

    private fun fail(msg: String): JSONObject = JSONObject().put("ok", false).put("error", msg)
}
