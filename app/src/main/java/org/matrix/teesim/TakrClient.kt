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
    private const val CONNECT_TIMEOUT_MS = 8000
    private const val READ_TIMEOUT_MS = 10000
    private const val USER_AGENT = "PhaseTEE-TAKR/1.0"
    private val NAME_RE = Regex("^[A-Za-z0-9._-]+\\.xml$")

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
            if (!path.startsWith("/api/download/") && !path.startsWith("/download/")) return null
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

    fun importLatestDownloaded(
        targetName: String = "keybox.xml",
        activate: Boolean = true,
        sinceMs: Long = 0L,
    ): JSONObject {
        val dirs = LinkedHashSet<String>()
        val candidates = ArrayList<File>()
        for (p in listOf("/storage/emulated/0/Download", "/sdcard/Download")) {
            val d = File(p)
            val canon = runCatching { d.canonicalPath }.getOrNull() ?: continue
            if (!d.isDirectory || !dirs.add(canon)) continue
            val files = d.listFiles { f ->
                f.isFile &&
                    f.name.lowercase().endsWith(".xml") &&
                    f.length() in 64L..MAX_XML_BYTES.toLong()
            } ?: continue
            for (f in files) {
                val head =
                    runCatching { f.readText(Charsets.UTF_8) }.getOrNull() ?: continue
                if (head.contains("<AndroidAttestation") || head.contains("<Keybox")) {
                    candidates.add(f)
                }
            }
        }
        if (candidates.isEmpty()) {
            return fail("No keybox XML found in Download directory")
        }

        // Prefer files modified >= sinceMs, then newest mtime first.
        candidates.sortWith { a, b ->
            val aRecent = sinceMs > 0L && a.lastModified() >= sinceMs
            val bRecent = sinceMs > 0L && b.lastModified() >= sinceMs
            if (aRecent != bRecent) return@sortWith bRecent.compareTo(aRecent)
            b.lastModified().compareTo(a.lastModified())
        }

        val recentTop =
            candidates
                .take(5)
                .filter { sinceMs <= 0L || it.lastModified() >= sinceMs }
                .ifEmpty { candidates.take(1) }

        var chosen = recentTop.first()
        var bestScore = Int.MIN_VALUE
        for (f in recentTop) {
            val score = scoreLocalKeybox(f)
            if (score > bestScore) {
                bestScore = score
                chosen = f
            }
        }

        val result = installValidatedXml(chosen.readBytes(), targetName, activate)
        if (result.optBoolean("ok", false)) {
            result.put("sourceFile", chosen.name)
        }
        return result
    }

    private fun scoreLocalKeybox(file: File): Int {
        val prov = KeyboxInspector.provisioningAt(file) ?: return 1 // factory / non-RKP
        if (!prov.isRkp) return 1
        val vb = prov.verifiedBootState?.lowercase().orEmpty()
        return when {
            vb == "green" && prov.hasValidatedEntity -> 3
            vb == "green" -> 2
            else -> 0
        }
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
        if (!text.contains("<AndroidAttestation") && !text.contains("<Keybox")) {
            return fail("XML must contain <AndroidAttestation> or <Keybox>")
        }

        val safeName = safeKeyboxName(rawTargetName)
        val dir = File(Const.DATA_DIR)
        dir.mkdirs()
        val tmp = File(dir, ".takr-verify-${UUID.randomUUID()}.xml")
        try {
            tmp.writeBytes(bytes)
            val inspection = KeyboxInspector.inspect(tmp.name, forceRefresh = false)
            val keys = inspection.optJSONArray("keys")
            if (!inspection.optBoolean("ok", false) || keys == null || keys.length() == 0) {
                tmp.delete()
                val err = inspection.optString("error", "Invalid keybox XML")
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
