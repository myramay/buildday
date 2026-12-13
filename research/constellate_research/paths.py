import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("CONSTELLATE_DATA", ROOT / "data"))
RAW = DATA / "raw"          # transient: deleted after features are extracted
DERIVED = DATA / "derived"  # per-subject features (git-ignored)
RESULTS = ROOT / "results"  # aggregate, non-identifying results only
