#!/usr/bin/env python3
"""T.A.K.R. (https://keybox.kowx712.cc) keybox catalog parser and RKP-green-first selector.

Uses Python standard library only. Respects T.A.K.R. rate limits via pacing,
persistent per-ID caching for immutable /rkp metadata, and graceful 429 backoff.
Downloads require a human-verified Cloudflare Turnstile token in the browser;
this script never attempts to bypass CAPTCHA challenges.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Callable

BASE_URL = "https://keybox.kowx712.cc"
DEFAULT_HOST = "keybox.kowx712.cc"
LIST_TTL_SECONDS = 600
MAX_LIST_LIMIT = 25
MAX_XML_BYTES = 128 * 1024
USER_AGENT = "PhaseTEE-TAKR/1.0"


class RateLimitedError(Exception):
    """Raised when T.A.K.R. returns HTTP 429 after exhausting retries."""


def clamp_limit(limit: int) -> int:
    return max(1, min(MAX_LIST_LIMIT, int(limit)))


def default_cache_path() -> Path:
    return Path.home() / ".cache" / "phasetee_takr_cache.json"


def load_cache(path: Path) -> dict[str, Any]:
    empty: dict[str, Any] = {"list_fetched_at": 0.0, "list": [], "rkp_by_id": {}}
    if not path.is_file():
        return empty
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return empty
    if not isinstance(data, dict):
        return empty
    return {
        "list_fetched_at": float(data.get("list_fetched_at") or 0.0),
        "list": data.get("list") if isinstance(data.get("list"), list) else [],
        "rkp_by_id": data.get("rkp_by_id") if isinstance(data.get("rkp_by_id"), dict) else {},
    }


def save_cache(path: Path, cache: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(cache, ensure_ascii=False, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=".takr_cache_", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(payload)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def fetch_json(
    url: str,
    timeout: float = 15.0,
    retries: int = 3,
    opener: Callable[..., Any] = urllib.request.urlopen,
    sleeper: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    last_err: Exception | None = None
    for attempt in range(max(1, retries)):
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json",
            },
        )
        try:
            with opener(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError(f"Expected JSON object from {url}")
            return parsed
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code == 429:
                if attempt + 1 < retries:
                    retry_after = exc.headers.get("Retry-After") if exc.headers else None
                    try:
                        wait_s = float(retry_after) if retry_after else float(2 * (attempt + 1))
                    except ValueError:
                        wait_s = float(2 * (attempt + 1))
                    sleeper(min(30.0, max(0.5, wait_s)))
                    continue
                raise RateLimitedError(f"HTTP 429 from {url}") from exc
            raise
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_err = exc
            if attempt + 1 < retries:
                sleeper(min(10.0, float(attempt + 1)))
                continue
            raise
    if last_err is not None:
        raise last_err
    raise RuntimeError(f"Failed to fetch {url}")


def _to_int(val: Any) -> int | None:
    if isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, str) and val.strip().isdigit():
        return int(val.strip())
    return None


def extract_rkp_fields(rkp_json: dict[str, Any] | None) -> dict[str, Any]:
    if not isinstance(rkp_json, dict):
        return {
            "vb_state": "",
            "manufacturer": "",
            "has_entity": False,
            "is_lost_device": None,
            "system_patch_level": None,
            "certs_issued": None,
        }
    pi = rkp_json.get("provisioning_info")
    pi = pi if isinstance(pi, dict) else {}
    cbor = rkp_json.get("cbor")
    cbor = cbor if isinstance(cbor, dict) else {}

    vb_raw = pi.get("vb_state")
    if not isinstance(vb_raw, str) or not vb_raw.strip():
        vb_raw = cbor.get("8")
    vb_state = vb_raw.strip().lower() if isinstance(vb_raw, str) else ""

    mfr_raw = rkp_json.get("manufacturer")
    if not isinstance(mfr_raw, str) or not mfr_raw.strip():
        mfr_raw = cbor.get("3")
    manufacturer = mfr_raw.strip() if isinstance(mfr_raw, str) else ""

    ent_raw = pi.get("validated_attested_entity")
    if not isinstance(ent_raw, str) or not ent_raw.strip():
        ent_raw = cbor.get("4")
    has_entity = bool(isinstance(ent_raw, str) and ent_raw.strip())

    if isinstance(pi.get("is_lost_device"), bool):
        is_lost_device: bool | None = pi["is_lost_device"]
    elif isinstance(cbor.get("6"), bool):
        is_lost_device = cbor["6"]
    else:
        is_lost_device = None

    patch_level = _to_int(pi.get("system_patch_level"))
    if patch_level is None:
        patch_level = _to_int(cbor.get("7"))

    certs_issued = _to_int(pi.get("certs_issued"))
    if certs_issued is None:
        certs_issued = _to_int(cbor.get("1"))

    return {
        "vb_state": vb_state,
        "manufacturer": manufacturer,
        "has_entity": has_entity,
        "is_lost_device": is_lost_device,
        "system_patch_level": patch_level,
        "certs_issued": certs_issued,
    }


def _tier_and_warning(item: dict[str, Any], rkp: dict[str, Any]) -> tuple[int, str, str]:
    is_rkp = bool(item.get("is_rkp"))
    root_type = str(item.get("root_type") or "").strip().lower()
    is_hw = root_type == "hardware"
    vb_state = rkp["vb_state"]
    has_entity = bool(rkp["has_entity"])
    is_lost = rkp["is_lost_device"] is True

    if is_rkp and vb_state == "green" and not is_lost and has_entity and is_hw:
        return 0, "RKP GREEN", ""
    if is_rkp and vb_state == "green" and not is_lost:
        warn = ""
        if not has_entity:
            warn = "RKP green keybox lacks validated_attested_entity (key 4)"
        elif not is_hw:
            warn = f"root_type={root_type or 'unknown'}"
        return 1, "RKP GREEN", warn
    if not is_rkp and is_hw:
        return 2, "FACTORY", ""
    if is_rkp:
        if is_lost:
            return 3, "RKP LOST", "Device marked lost in RKP provisioningInfo"
        if vb_state:
            return 3, f"RKP {vb_state.upper()}", f"RKP vb_state={vb_state} (not green)"
        return 3, "RKP UNKNOWN", "RKP metadata not fetched or missing vb_state"
    return 3, "OTHER", f"root_type={root_type or 'unknown'}"


def rank_candidates(items: list[dict[str, Any]], rkp_by_id: dict[str, Any]) -> list[dict[str, Any]]:
    candidates: list[dict[str, Any]] = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        if str(raw.get("status") or "").lower() != "valid":
            continue
        if raw.get("display") is False:
            continue
        kid = raw.get("id")
        if kid is None:
            continue
        rkp_raw = rkp_by_id.get(str(kid))
        rkp = extract_rkp_fields(rkp_raw if isinstance(rkp_raw, dict) else None)
        tier, badge, warning = _tier_and_warning(raw, rkp)
        root_type = str(raw.get("root_type") or "").strip().lower()
        candidates.append(
            {
                "id": int(kid),
                "status": "valid",
                "tier": tier,
                "badge": badge,
                "recommended": False,
                "is_rkp": bool(raw.get("is_rkp")),
                "root_type": root_type,
                "key_format": str(raw.get("key_format") or ""),
                "cert_count": _to_int(raw.get("cert_count")) or 0,
                "strongbox": raw.get("strongbox") if isinstance(raw.get("strongbox"), list) else [],
                "nearest_expiry": str(raw.get("nearest_expiry") or ""),
                "created_at": str(raw.get("created_at") or ""),
                "download_count": _to_int(raw.get("download_count")) or 0,
                "vb_state": rkp["vb_state"],
                "has_entity": rkp["has_entity"],
                "is_lost_device": rkp["is_lost_device"],
                "manufacturer": rkp["manufacturer"],
                "system_patch_level": rkp["system_patch_level"],
                "certs_issued": rkp["certs_issued"],
                "warning": warning,
                "page_url": f"{BASE_URL}/?id={int(kid)}",
            }
        )

    candidates.sort(
        key=lambda c: (
            c["tier"],
            -(1 if c["root_type"] == "hardware" else 0),
            -(1 if c["has_entity"] else 0),
            c["nearest_expiry"],
        ),
        reverse=False,
    )
    # Full deterministic comparator matching spec (descending tie-breakers within same tier)
    def _sort_key(c: dict[str, Any]) -> tuple[Any, ...]:
        exp_ord = c["nearest_expiry"]
        created_ord = c["created_at"]
        return (
            -c["tier"],
            1 if c["root_type"] == "hardware" else 0,
            1 if c["has_entity"] else 0,
            exp_ord,
            c["system_patch_level"] or 0,
            created_ord,
            c["download_count"],
            c["id"],
        )

    candidates.sort(key=_sort_key, reverse=True)
    if candidates and candidates[0]["tier"] <= 2:
        candidates[0]["recommended"] = True
    return candidates


def validate_download_url(raw_url: str) -> str:
    parsed = urllib.parse.urlparse((raw_url or "").strip())
    if parsed.scheme.lower() != "https":
        raise ValueError("Download URL must use https://")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("Download URL must not include userinfo")
    host = (parsed.hostname or "").lower()
    if host != DEFAULT_HOST:
        raise ValueError(f"Download URL host must be {DEFAULT_HOST}")
    if parsed.port not in (None, 443):
        raise ValueError("Download URL port must be 443")
    if not parsed.path or parsed.path == "/":
        raise ValueError("Download URL path is empty")
    return raw_url.strip()


class _SameHostRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        validate_download_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def validate_keybox_xml(xml_bytes: bytes) -> str:
    if len(xml_bytes) > MAX_XML_BYTES:
        raise ValueError(f"Keybox XML exceeds max size ({MAX_XML_BYTES} bytes)")
    text = xml_bytes.decode("utf-8", errors="strict")
    if "<AndroidAttestation" not in text and "<Keybox" not in text:
        raise ValueError("File does not contain <AndroidAttestation> or <Keybox>")
    try:
        ET.fromstring(text)
    except ET.ParseError as exc:
        raise ValueError(f"Invalid XML: {exc}") from exc
    return text


def download_keybox_xml(
    url: str,
    out_path: Path,
    timeout: float = 15.0,
    opener: Callable[..., Any] | None = None,
) -> Path:
    safe_url = validate_download_url(url)
    req = urllib.request.Request(safe_url, headers={"User-Agent": USER_AGENT})
    if opener is None:
        url_opener = urllib.request.build_opener(_SameHostRedirectHandler()).open
    else:
        url_opener = opener
    with url_opener(req, timeout=timeout) as resp:
        data = resp.read(MAX_XML_BYTES + 1)
    text = validate_keybox_xml(data)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".keybox_", suffix=".xml", dir=str(out_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp_name, out_path)
        try:
            os.chmod(out_path, 0o600)
        except OSError:
            pass
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return out_path


def fetch_candidates(
    limit: int = MAX_LIST_LIMIT,
    max_rkp: int = 10,
    delay: float = 0.8,
    cache_path: Path | None = None,
    use_cache: bool = True,
    fetch_fn: Callable[[str], dict[str, Any]] | None = None,
    sleeper: Callable[[float], None] = time.sleep,
    now_fn: Callable[[], float] = time.time,
) -> dict[str, Any]:
    lim = clamp_limit(limit)
    fetcher = fetch_fn or (lambda u: fetch_json(u, retries=2, sleeper=sleeper))
    cache: dict[str, Any] = (
        load_cache(cache_path) if (use_cache and cache_path is not None) else {"list_fetched_at": 0.0, "list": [], "rkp_by_id": {}}
    )
    now = now_fn()
    rate_limited = False
    stale = False
    error_msg = ""

    list_age = now - float(cache.get("list_fetched_at") or 0.0)
    items: list[dict[str, Any]] = cache.get("list") or []
    if not use_cache or not items or list_age >= LIST_TTL_SECONDS:
        try:
            resp = fetcher(f"{BASE_URL}/api/keyboxes?sort=status&page=1&limit={lim}")
            new_items = resp.get("keyboxes")
            if isinstance(new_items, list):
                items = new_items
                cache["list"] = items
                cache["list_fetched_at"] = now
        except RateLimitedError as exc:
            rate_limited = True
            error_msg = str(exc)
            stale = bool(items)
        except Exception as exc:
            error_msg = str(exc)
            stale = bool(items)

    rkp_by_id: dict[str, Any] = cache.get("rkp_by_id") or {}
    probed = 0
    for item in items:
        if probed >= max(0, max_rkp) or rate_limited:
            break
        if not isinstance(item, dict):
            continue
        if str(item.get("status") or "").lower() != "valid":
            continue
        if item.get("display") is False:
            continue
        if not item.get("is_rkp"):
            continue
        kid_str = str(item.get("id"))
        if kid_str in rkp_by_id:
            continue
        if probed > 0 and delay > 0:
            sleeper(delay)
        try:
            rkp_data = fetcher(f"{BASE_URL}/api/keyboxes/{kid_str}/rkp")
            rkp_by_id[kid_str] = rkp_data
            probed += 1
        except RateLimitedError as exc:
            rate_limited = True
            error_msg = str(exc)
            break
        except Exception as exc:
            error_msg = str(exc)
            probed += 1
            continue

    cache["rkp_by_id"] = rkp_by_id
    if use_cache and cache_path is not None:
        try:
            save_cache(cache_path, cache)
        except OSError:
            pass

    candidates = rank_candidates(items, rkp_by_id)
    recommended = candidates[0] if candidates and candidates[0].get("recommended") else None
    return {
        "ok": True,
        "source": BASE_URL,
        "cached_at": float(cache.get("list_fetched_at") or 0.0),
        "rate_limited": rate_limited,
        "stale": stale,
        "error": error_msg,
        "probed_rkp": probed,
        "total_valid": len(candidates),
        "recommended": recommended,
        "candidates": candidates,
    }


def format_table(result: dict[str, Any]) -> str:
    lines: list[str] = []
    lines.append(f"Source: {result.get('source', BASE_URL)}")
    lines.append(
        f"Valid candidates: {result.get('total_valid', 0)} | "
        f"RKP probed: {result.get('probed_rkp', 0)} | "
        f"rate_limited: {result.get('rate_limited', False)} | "
        f"stale: {result.get('stale', False)}"
    )
    if result.get("error"):
        lines.append(f"Note: {result['error']}")
    lines.append("")
    header = f"{'Rank':<5} {'ID':<6} {'Badge':<12} {'Mfr':<12} {'Expiry':<12} {'Fmt':<7} {'URL'}"
    lines.append(header)
    lines.append("-" * len(header))
    for idx, c in enumerate(result.get("candidates", []), start=1):
        exp = (c.get("nearest_expiry") or "")[:10]
        mfr = (c.get("manufacturer") or "-")[:11]
        lines.append(
            f"{idx:<5} {c['id']:<6} {c['badge']:<12} {mfr:<12} {exp:<12} {c.get('key_format') or '-':<7} {c['page_url']}"
        )
    lines.append("")
    lines.append(
        "Download note: POST /api/keyboxes/<id>/download requires a human-verified "
        "Cloudflare Turnstile token. Open the recommended page_url in a browser, "
        "complete verification, then pass the temporary download link to --download-url."
    )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Parse T.A.K.R. keybox catalog and prioritize RKP green.")
    parser.add_argument("--json", action="store_true", help="Output JSON instead of text table")
    parser.add_argument("--limit", type=int, default=MAX_LIST_LIMIT, help="Catalog page size (1..25)")
    parser.add_argument("--max-rkp", type=int, default=10, help="Max uncached /rkp requests per run")
    parser.add_argument("--delay", type=float, default=0.8, help="Delay in seconds between /rkp calls")
    parser.add_argument("--cache", type=Path, default=default_cache_path(), help="Cache JSON path")
    parser.add_argument("--no-cache", action="store_true", help="Bypass disk cache")
    parser.add_argument("--download-url", type=str, default="", help="Temporary T.A.K.R. download URL to save")
    parser.add_argument("--out", type=Path, default=Path("keybox.xml"), help="Output path for --download-url")
    args = parser.parse_args(argv)

    if args.download_url:
        try:
            saved = download_keybox_xml(args.download_url, args.out)
        except Exception as exc:
            print(f"ERROR: {exc}", file=sys.stderr)
            return 1
        print(f"Saved validated keybox XML to {saved}")
        return 0

    result = fetch_candidates(
        limit=args.limit,
        max_rkp=args.max_rkp,
        delay=args.delay,
        cache_path=None if args.no_cache else args.cache,
        use_cache=not args.no_cache,
    )
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(format_table(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
