#!/usr/bin/env python3
"""Unit tests for takr_keybox.py."""

from __future__ import annotations

import io
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import takr_keybox as takr


class _FakeResponse:
    def __init__(self, body: bytes):
        self._buf = io.BytesIO(body)

    def read(self, n: int = -1) -> bytes:
        return self._buf.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False


class TakrKeyboxTests(unittest.TestCase):
    def test_extract_rkp_fields_from_provisioning_info_and_cbor_fallback(self) -> None:
        pi_payload = {
            "manufacturer": "Google",
            "provisioning_info": {
                "vb_state": "GREEN",
                "validated_attested_entity": "com.example.entity",
                "is_lost_device": False,
                "system_patch_level": 20260501,
                "certs_issued": 12,
            },
        }
        got = takr.extract_rkp_fields(pi_payload)
        self.assertEqual(got["vb_state"], "green")
        self.assertEqual(got["manufacturer"], "Google")
        self.assertTrue(got["has_entity"])
        self.assertIs(got["is_lost_device"], False)
        self.assertEqual(got["system_patch_level"], 20260501)
        self.assertEqual(got["certs_issued"], 12)

        cbor_only = {
            "cbor": {
                "1": 7,
                "3": "OnePlus",
                "4": "entity-name",
                "6": True,
                "7": 20260101,
                "8": "orange",
            }
        }
        got2 = takr.extract_rkp_fields(cbor_only)
        self.assertEqual(got2["vb_state"], "orange")
        self.assertEqual(got2["manufacturer"], "OnePlus")
        self.assertTrue(got2["has_entity"])
        self.assertIs(got2["is_lost_device"], True)
        self.assertEqual(got2["system_patch_level"], 20260101)
        self.assertEqual(got2["certs_issued"], 7)

    def test_rank_candidates_four_tier_order(self) -> None:
        items = [
            {
                "id": 10,
                "status": "valid",
                "display": True,
                "is_rkp": True,
                "root_type": "hardware",
                "nearest_expiry": "2027-06-01T00:00:00Z",
                "created_at": "2026-12-20T00:00:00Z",
                "download_count": 500,
                "key_format": "ecdsa",
            },
            {
                "id": 20,
                "status": "valid",
                "display": True,
                "is_rkp": False,
                "root_type": "hardware",
                "nearest_expiry": "2028-01-01T00:00:00Z",
                "created_at": "2026-12-21T00:00:00Z",
                "download_count": 999,
                "key_format": "rsa",
            },
            {
                "id": 30,
                "status": "valid",
                "display": True,
                "is_rkp": True,
                "root_type": "hardware",
                "nearest_expiry": "2027-03-01T00:00:00Z",
                "created_at": "2026-12-22T00:00:00Z",
                "download_count": 100,
                "key_format": "ecdsa",
            },
            {
                "id": 40,
                "status": "valid",
                "display": True,
                "is_rkp": True,
                "root_type": "hardware",
                "nearest_expiry": "2027-02-01T00:00:00Z",
                "created_at": "2026-12-25T00:00:00Z",
                "download_count": 50,
                "key_format": "ecdsa",
            },
            {
                "id": 50,
                "status": "revoked",
                "display": True,
                "is_rkp": False,
                "root_type": "hardware",
                "nearest_expiry": "2030-01-01T00:00:00Z",
            },
        ]
        rkp_by_id = {
            "10": {"provisioning_info": {"vb_state": "orange", "validated_attested_entity": "e1", "is_lost_device": False}},
            "30": {"provisioning_info": {"vb_state": "green", "is_lost_device": False}},  # Tier 1: no entity
            "40": {"provisioning_info": {"vb_state": "green", "validated_attested_entity": "e4", "is_lost_device": False}},  # Tier 0
        }
        ranked = takr.rank_candidates(items, rkp_by_id)
        self.assertEqual([c["id"] for c in ranked], [40, 30, 20, 10])
        self.assertEqual([c["tier"] for c in ranked], [0, 1, 2, 3])
        self.assertTrue(ranked[0]["recommended"])
        self.assertFalse(ranked[1]["recommended"])

    def test_fetch_json_retries_on_429(self) -> None:
        calls = {"n": 0}
        sleeps: list[float] = []

        def fake_open(_req, timeout=15.0):
            calls["n"] += 1
            if calls["n"] == 1:
                raise urllib.error.HTTPError(
                    url="https://keybox.kowx712.cc/api/keyboxes",
                    code=429,
                    msg="Too Many Requests",
                    hdrs={"Retry-After": "1"},
                    fp=None,
                )
            return _FakeResponse(b'{"keyboxes": []}')

        data = takr.fetch_json(
            "https://keybox.kowx712.cc/api/keyboxes",
            retries=2,
            opener=fake_open,
            sleeper=sleeps.append,
        )
        self.assertEqual(data, {"keyboxes": []})
        self.assertEqual(calls["n"], 2)
        self.assertEqual(sleeps, [1.0])

    def test_fetch_candidates_handles_partial_429_gracefully(self) -> None:
        def fake_fetch(url: str):
            if "/api/keyboxes?" in url:
                return {
                    "keyboxes": [
                        {"id": 1, "status": "valid", "display": True, "is_rkp": True, "root_type": "hardware"},
                        {"id": 2, "status": "valid", "display": True, "is_rkp": True, "root_type": "hardware"},
                    ]
                }
            if url.endswith("/1/rkp"):
                return {"provisioning_info": {"vb_state": "green", "validated_attested_entity": "ok"}}
            raise takr.RateLimitedError("HTTP 429")

        result = takr.fetch_candidates(
            max_rkp=5,
            delay=0.0,
            use_cache=False,
            fetch_fn=fake_fetch,
            sleeper=lambda _s: None,
        )
        self.assertTrue(result["rate_limited"])
        self.assertEqual(result["total_valid"], 2)
        self.assertEqual(result["candidates"][0]["id"], 1)
        self.assertEqual(result["candidates"][0]["tier"], 0)
        self.assertEqual(result["candidates"][1]["tier"], 3)

    def test_download_keybox_xml_url_allowlist_and_xml_validation(self) -> None:
        for bad_url in [
            "http://keybox.kowx712.cc/api/download/tok",
            "https://evil.example/api/download/tok",
            "https://keybox.kowx712.cc@evil.example/api/download/tok",
            "https://keybox.kowx712.cc:8443/api/download/tok",
        ]:
            with self.assertRaises(ValueError):
                takr.validate_download_url(bad_url)

        valid_xml = b"<AndroidAttestation><NumberOfKeyboxes>1</NumberOfKeyboxes><Keybox/></AndroidAttestation>"
        with tempfile.TemporaryDirectory() as tmpdir:
            out = Path(tmpdir) / "keybox.xml"
            takr.download_keybox_xml(
                "https://keybox.kowx712.cc/api/download/abc123",
                out,
                opener=lambda _req, timeout=15.0: _FakeResponse(valid_xml),
            )
            self.assertEqual(out.read_bytes(), valid_xml)

            with self.assertRaises(ValueError):
                takr.download_keybox_xml(
                    "https://keybox.kowx712.cc/api/download/abc123",
                    out,
                    opener=lambda _req, timeout=15.0: _FakeResponse(b"<html>not xml</html>"),
                )


if __name__ == "__main__":
    unittest.main()
