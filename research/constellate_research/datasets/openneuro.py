"""Minimal read-only access to public OpenNeuro datasets on S3 (no credentials needed)."""
from __future__ import annotations

import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

BUCKET = "https://s3.amazonaws.com/openneuro.org"


def _get(url: str, timeout: int = 120, tries: int = 4) -> bytes:
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=timeout) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))
    raise RuntimeError("unreachable")


def list_keys(prefix: str) -> list[tuple[str, int]]:
    """All object keys (and sizes) under a prefix, following pagination."""
    out, token = [], None
    while True:
        q = {"list-type": "2", "prefix": prefix}
        if token:
            q["continuation-token"] = token
        xml = _get(f"{BUCKET}?{urllib.parse.urlencode(q)}").decode()
        out += [(k, int(s)) for k, s in re.findall(r"<Key>(.*?)</Key>.*?<Size>(\d+)</Size>", xml, flags=re.S)]
        m = re.search(r"<NextContinuationToken>(.*?)</NextContinuationToken>", xml)
        if not m:
            return out
        token = m.group(1)


def fetch(key: str, dest_root: Path) -> Path:
    """Download one object to dest_root/<key>, skipping it if already present with content."""
    dest = dest_root / key
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    tmp.write_bytes(_get(f"{BUCKET}/{urllib.parse.quote(key)}"))
    tmp.rename(dest)
    return dest
