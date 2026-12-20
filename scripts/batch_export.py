#!/usr/bin/env python3
"""Render every PNG/JPEG artwork file using a selected garment template."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from mockup_engine import SUPPORTED_ARTWORK, initialize_assets, render_mockup

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Batch-export artwork files as garment mockup PNGs."
    )
    parser.add_argument(
        "--artworks-dir",
        type=Path,
        default=ROOT / "artworks",
        help="Directory containing PNG or JPEG artwork",
    )
    parser.add_argument(
        "--template",
        type=Path,
        default=ROOT / "templates" / "white-shirt.xcf",
        help="Template XCF to use",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=ROOT / "output",
        help="Directory for generated mockup PNGs",
    )
    args = parser.parse_args()
    try:
        initialize_assets(ROOT)
        artwork_dir = args.artworks_dir.expanduser().resolve()
        template = args.template.expanduser().resolve()
        output_dir = args.output_dir.expanduser().resolve()
        artworks = sorted(
            path for path in artwork_dir.iterdir()
            if path.is_file() and path.suffix.lower() in SUPPORTED_ARTWORK
        )
        if not artworks:
            raise FileNotFoundError(
                f"No PNG or JPEG artwork found in {artwork_dir}"
            )
        if not template.is_file():
            raise FileNotFoundError(f"Template not found: {template}")
        results = [
            render_mockup(template, artwork, output_dir / f"mockup-{index:03d}.png")
            for index, artwork in enumerate(artworks, start=1)
        ]
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    for result in results:
        print(f"Created mockup: {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
