"""Build all categorized mods in Mod Series A into dist/*.zip."""

import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"

MODS = [
    ("economy/card-trader", "card-trader.zip"),
    ("relics/feline-indenture", "feline-indenture.zip"),
    ("utility/deck-planner", "deck-planner.zip"),
]


def build_one(rel_dir: str, out_name: str) -> Path:
    mod_dir = ROOT / rel_dir
    manifest = json.loads((mod_dir / "mod.json").read_text(encoding="utf8"))
    if manifest.get("format") != 1 or not manifest.get("id"):
        raise ValueError(f"Invalid mod.json in {rel_dir}")

    DIST.mkdir(parents=True, exist_ok=True)
    out_zip = DIST / out_name
    files = sorted(
        p
        for p in mod_dir.rglob("*")
        if p.is_file() and "__pycache__" not in p.parts and p.suffix != ".pyc"
    )
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in files:
            zf.write(path, path.relative_to(mod_dir).as_posix())
    print(f"Built {out_zip.relative_to(ROOT).as_posix()} ({out_zip.stat().st_size} bytes, {len(files)} files)")
    return out_zip


def main() -> None:
    for rel_dir, out_name in MODS:
        build_one(rel_dir, out_name)


if __name__ == "__main__":
    main()
