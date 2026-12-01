#!/usr/bin/env python3
"""Download official MOI NLSC (TGOS) boundary shapefiles via data.gov.tw API and record manifest.json."""
import hashlib
import json
import os
import subprocess
import urllib.parse
import zipfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GEO_DIR = ROOT / "data" / "source" / "geo"
META_DIR = GEO_DIR / "meta"
META_DIR.mkdir(parents=True, exist_ok=True)

DATASETS = [
    ("county", 7442, "SHP"),
    ("town", 7441, "SHP"),
    ("village", 7438, "SHP"),
]


def fetch_json(url: str) -> dict:
    out = subprocess.check_output(["curl", "-sL", url], text=True)
    return json.loads(out)


def encode_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    path = urllib.parse.quote(parts.path, safe="/")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, parts.query, parts.fragment))


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    manifest = {
        "provider": "內政部國土測繪中心",
        "license": "政府資料開放授權條款－第1版 (data.gov.tw license: 1)",
        "license_url": "https://data.gov.tw/license",
        "downloaded_date": str(date.today()),
        "datasets": {},
    }

    for key, ds_id, wanted_fmt in DATASETS:
        api_url = f"https://data.gov.tw/api/v2/rest/dataset/{ds_id}"
        meta = fetch_json(api_url)["result"]
        dist = next(
            (d for d in meta["distribution"] if d.get("resourceFormat") == wanted_fmt),
            meta["distribution"][0],
        )
        raw_url = dist["resourceDownloadUrl"]
        dl_url = encode_url(raw_url)
        zip_path = GEO_DIR / f"{key}.zip"
        if not zip_path.exists() or zip_path.stat().st_size < 1024:
            print(f"Downloading {key} from {dl_url} ...")
            subprocess.check_call(["curl", "-sSL", "-o", str(zip_path), dl_url])
        digest = sha256_file(zip_path)
        size = zip_path.stat().st_size
        print(f"  {key}.zip: {size:,} bytes, sha256={digest[:16]}...")

        out_dir = GEO_DIR / key
        out_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(out_dir)

        shp_files = list(out_dir.rglob("*.shp"))
        manifest["datasets"][key] = {
            "dataset_id": ds_id,
            "title": meta.get("title"),
            "license": meta.get("license"),
            "description": dist.get("resourceDescription"),
            "url": raw_url,
            "sha256": digest,
            "size_bytes": size,
            "shp_files": [str(p.relative_to(ROOT)) for p in shp_files],
        }

    manifest_path = META_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved manifest to {manifest_path}")


if __name__ == "__main__":
    main()
