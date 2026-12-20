#!/usr/bin/env python3
"""Create a recolored editable garment template."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from mockup_engine import TEMPLATES, create_template, validate_color

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create a recolored shirt or hoodie XCF template."
    )
    parser.add_argument("--template", choices=sorted(TEMPLATES), default="white-shirt")
    parser.add_argument("--color", required=True, help="Garment color in #RRGGBB format")
    parser.add_argument(
        "--output",
        type=Path,
        help="Destination XCF (defaults to templates/<template>-<color>.xcf)",
    )
    args = parser.parse_args()
    try:
        color = validate_color(args.color)
        kind, _ = TEMPLATES[args.template]
        destination = args.output or (
            ROOT / "templates" / f"{args.template}-{color[1:]}.xcf"
        )
        result = create_template(destination.expanduser().resolve(), kind, color)
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(f"Created recolored template: {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
