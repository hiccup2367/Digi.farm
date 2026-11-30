"""Minimal every.farm Developer API client for Python pipelines (standard library only).

Mirrors src/everyfarm/client.js. Base URL https://api.every.farm, Bearer token auth,
waits and retries on the per-minute rate limit (429 with retryAfterSeconds).
For a full farm snapshot use `node tools/export-farm.mjs`, then `load_bundle()` here.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


class EveryFarm:
    def __init__(self, token: str | None = None, base_url: str = "https://api.every.farm", max_retries: int = 3):
        self.token = token or os.environ.get("EVERYFARM_TOKEN")
        self.base_url = base_url.rstrip("/")
        self.max_retries = max_retries

    def request(self, method: str, path: str, query: dict | None = None, body=None):
        url = self.base_url + path
        if query:
            url += "?" + urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})
        data = json.dumps(body).encode() if body is not None else None
        for attempt in range(self.max_retries + 1):
            req = urllib.request.Request(url, data=data, method=method)
            req.add_header("Accept", "application/json")
            if data is not None:
                req.add_header("Content-Type", "application/json")
            if self.token:
                req.add_header("Authorization", f"Bearer {self.token}")
            try:
                with urllib.request.urlopen(req, timeout=60) as r:
                    txt = r.read().decode()
                    return json.loads(txt) if txt else None
            except urllib.error.HTTPError as e:
                payload = e.read().decode()
                try:
                    j = json.loads(payload)
                except ValueError:
                    j = {"error": payload}
                if e.code == 429 and j.get("retryAfterSeconds") and attempt < self.max_retries:
                    time.sleep(float(j["retryAfterSeconds"]))
                    continue
                if e.code >= 500 and attempt < self.max_retries:
                    time.sleep(2**attempt)
                    continue
                raise RuntimeError(f"every.farm {e.code} on {path}: {j.get('error', j)}") from None

    def farms(self):
        return self.request("GET", "/v1/farms")

    def farm(self, farm_id):
        return self.request("GET", f"/v1/farms/{farm_id}")

    def blocks(self, farm_id, limit=500):
        return self.request("GET", f"/v1/farms/{farm_id}/blocks", {"limit": limit})

    def block_headers(self, farm_id):
        return self.request("GET", f"/v1/farms/{farm_id}/block-headers")

    def block_values(self, block_id, period=None):
        return self.request("GET", f"/v1/blocks/{block_id}/values", {"period": period})

    def dataset_geojson(self, dataset_id):
        return self.request("GET", f"/v1/datasets/{dataset_id}/geojson")

    def datapoints(self, collector_id, max_points=2000):
        out, after = [], None
        while len(out) < max_points:
            page = self.request("GET", f"/v1/collectors/{collector_id}/datapoints", {"limit": 200, "start_after": after, "resolve_images": "false"})
            items = page if isinstance(page, list) else next((v for v in (page or {}).values() if isinstance(v, list)), [])
            if not items:
                break
            out.extend(items)
            after = items[-1].get("id")
            if len(items) < 200 or not after:
                break
        return out

    def bulk_upsert_block_values(self, farm_id, values, block_key="id", create_missing_headers=True):
        return self.request("POST", f"/v1/farms/{farm_id}/block-values:bulkUpsert", body={"blockKey": block_key, "createMissingHeaders": create_missing_headers, "values": values})


def load_bundle(path: str | Path) -> dict:
    """Load a digifarm.bundle/v1 snapshot (see docs/DATA_SCHEMA.md)."""
    b = json.loads(Path(path).read_text())
    if b.get("schema") != "digifarm.bundle/v1":
        raise ValueError("not a digifarm.bundle/v1 file")
    return b
