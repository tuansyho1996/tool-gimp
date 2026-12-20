#!/usr/bin/env python3
"""Initialize the T-shirt mockup engine and render one design."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from mockup_engine import TEMPLATES, initialize_assets, render_mockup

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create templates, sample assets, and a T-shirt mockup."
    )
    parser.add_argument(
        "--template",
        choices=sorted(TEMPLATES),
        default="white-shirt",
        help="Garment template to use (default: white-shirt)",
    )
    parser.add_argument(
        "--artwork",
        type=Path,
        default=ROOT / "artworks" / "design-001.png",
        help="PNG or JPEG design file",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=ROOT / "output" / "mockup-001.png",
        help="Path for the rendered PNG",
    )
    parser.add_argument(
        "--force-setup",
        action="store_true",
        help="Regenerate the built-in templates, sample design, and mask",
    )
    args = parser.parse_args()
    try:
        initialize_assets(ROOT, overwrite=args.force_setup)
        artwork = args.artwork.expanduser().resolve()
        output = args.output.expanduser().resolve()
        template = ROOT / "templates" / f"{args.template}.xcf"
        result = render_mockup(template, artwork, output)
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(f"Created mockup: {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
