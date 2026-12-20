#!/usr/bin/env python3
"""Create a layered product mockup through GIMP 3's Python batch interface."""

from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

WIDTH = 1600
HEIGHT = 1200
OUTPUT_NAME = "t-shirt-mockup"


def svg(contents: str) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" '
        f'height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}">{contents}</svg>'
    )


def create_layers(
    shirt_color: str = "#f1eee5",
    print_color: str = "#294b42",
    brand_text: str = "NOMA",
) -> list[tuple[str, str]]:
    return [
        (
            "01 - Studio backdrop",
            svg(
                """
                <defs>
                  <linearGradient id="wall" x2="0" y2="1">
                    <stop stop-color="#faf7ef"/>
                    <stop offset="1" stop-color="#eee7da"/>
                  </linearGradient>
                </defs>
                <rect width="1600" height="1200" fill="url(#wall)"/>
                <circle cx="800" cy="530" r="520" fill="#e7cda9" opacity=".12"/>
                <path d="M0 1015H1600V1200H0Z" fill="#e8dfcf"/>
                <path d="M0 1015H1600" stroke="#ddd2bf" stroke-width="2"/>
                """
            ),
        ),
        (
            "02 - Floor shadow",
            svg(
                """
                <ellipse cx="820" cy="1052" rx="430" ry="55" fill="#544537" opacity=".14"/>
                <ellipse cx="820" cy="1058" rx="350" ry="34" fill="#544537" opacity=".10"/>
                """
            ),
        ),
        (
            "03 - T-shirt",
            svg(
                f"""
                <defs>
                  <linearGradient id="shirt" x1="0" x2="1">
                    <stop stop-color="{shirt_color}"/>
                    <stop offset=".18" stop-color="#ffffff" stop-opacity=".18"/>
                    <stop offset=".72" stop-color="{shirt_color}" stop-opacity=".98"/>
                    <stop offset="1" stop-color="#000000" stop-opacity=".10"/>
                  </linearGradient>
                  <radialGradient id="cloth">
                    <stop stop-color="#ffffff" stop-opacity=".16"/>
                    <stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
                  </radialGradient>
                </defs>
                <path d="M640 264
                         Q684 194 782 170
                         Q817 214 820 214
                         Q823 214 858 170
                         Q956 194 1000 264
                         L1137 328
                         Q1184 350 1167 405
                         L1112 555
                         L1036 530
                         L1058 1012
                         Q814 1065 582 1012
                         L604 530
                         L528 555
                         L473 405
                         Q456 350 503 328Z"
                      fill="url(#shirt)" stroke="#d1cbbb" stroke-width="4"/>
                <ellipse cx="820" cy="217" rx="118" ry="84" fill="url(#cloth)"/>
                """
            ),
        ),
        (
            "04 - Collar and hem",
            svg(
                f"""
                <path d="M704 244Q820 316 936 244"
                      fill="none" stroke="#d4cfbf" stroke-width="34"/>
                <path d="M710 238Q820 302 930 238"
                      fill="none" stroke="{shirt_color}" stroke-width="24"/>
                <path d="M691 1010Q820 1040 949 1010"
                      fill="none" stroke="#d4cfbf" stroke-width="18"/>
                <path d="M503 328L604 530"
                      fill="none" stroke="#d4cfbf" stroke-width="12"/>
                <path d="M1137 328L1036 530"
                      fill="none" stroke="#d4cfbf" stroke-width="12"/>
                """
            ),
        ),
        (
            "05 - Fabric details",
            svg(
                """
                <g fill="none" stroke="#9a927f" stroke-linecap="round" opacity=".22">
                  <path d="M754 350Q721 580 736 890" stroke-width="5"/>
                  <path d="M886 350Q919 580 904 890" stroke-width="5"/>
                  <path d="M816 338Q805 620 820 938" stroke-width="3"/>
                  <path d="M626 555Q680 590 720 578" stroke-width="4"/>
                  <path d="M920 578Q960 590 1014 555" stroke-width="4"/>
                </g>
                <g fill="none" stroke="#fff" stroke-width="2" opacity=".32">
                  <path d="M697 265Q820 337 943 265"/>
                  <path d="M584 535Q566 720 590 938"/>
                  <path d="M1056 535Q1074 720 1050 938"/>
                </g>
                """
            ),
        ),
        (
            "06 - Chest print",
            svg(
                f"""
                <g text-anchor="middle" font-family="DejaVu Sans, sans-serif" fill="{print_color}">
                  <text x="820" y="505" font-size="28" letter-spacing="9">EVERYDAY</text>
                  <text x="820" y="580" font-family="DejaVu Serif, serif" font-size="82" letter-spacing="-2">{brand_text}</text>
                  <path d="M690 618H950" stroke="{print_color}" stroke-width="3"/>
                  <text x="820" y="654" font-size="14" letter-spacing="5">STUDIO SERIES / 01</text>
                </g>
                """
            ),
        ),
        (
            "07 - Editorial typography",
            svg(
                """
                <g fill="#32453d" font-family="DejaVu Sans, sans-serif">
                  <text x="145" y="145" font-size="13" letter-spacing="4">NOMA / OBJECTS FOR DAILY LIFE</text>
                  <text x="145" y="320" font-family="DejaVu Serif, serif" font-size="68">Made to</text>
                  <text x="145" y="400" font-family="DejaVu Serif, serif" font-size="68">live in.</text>
                  <text x="148" y="452" font-size="17" fill="#777267" letter-spacing="1">A relaxed essential in soft, weighty cotton.</text>
                  <text x="145" y="1088" font-size="11" letter-spacing="2.2" fill="#786f61">100% COTTON  ·  RELAXED FIT  ·  RESPONSIBLY MADE</text>
                  <text x="1455" y="1088" font-size="11" letter-spacing="2" text-anchor="end" fill="#786f61">GARMENT STUDY / 01</text>
                </g>
                <path d="M145 164H195" stroke="#d98758" stroke-width="3"/>
                <path d="M145 1018H1455" stroke="#cfc4b4" stroke-width="1"/>
                """
            ),
        ),
    ]


def gimp_command() -> list[str]:
    executable = shutil.which("gimp")
    if executable:
        return [executable]
    flatpak = shutil.which("flatpak")
    if flatpak:
        return [flatpak, "run", "--command=gimp", "org.gimp.GIMP"]
    raise RuntimeError(
        "GIMP was not found. Install GIMP 3.x or make its executable available on PATH."
    )


def run_gimp(command: list[str]) -> tuple[int, str]:
    with subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=(os.name == "posix"),
    ) as process:
        try:
            output, _ = process.communicate(timeout=180)
        except subprocess.TimeoutExpired:
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGTERM)
            else:
                process.terminate()
            try:
                output, _ = process.communicate(timeout=5)
            except subprocess.TimeoutExpired:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
                output, _ = process.communicate()
            raise RuntimeError(f"GIMP timed out after 180 seconds.\n{output}")
    return process.returncode, output


def run(
    output_dir: Path,
    shirt_color: str,
    print_color: str,
    brand_text: str,
) -> tuple[Path, Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    xcf_path = output_dir / f"{OUTPUT_NAME}.xcf"
    png_path = output_dir / f"{OUTPUT_NAME}.png"

    with tempfile.TemporaryDirectory(prefix=".gimp-mockup-", dir=output_dir) as temp:
        temp_dir = Path(temp)
        layer_paths: list[tuple[str, Path]] = []
        for index, (name, artwork) in enumerate(
            create_layers(shirt_color, print_color, brand_text)
        ):
            layer_path = temp_dir / f"layer-{index:02}.svg"
            layer_path.write_text(artwork, encoding="utf-8")
            layer_paths.append((name, layer_path))

        layer_data = [(name, str(path)) for name, path in layer_paths]
        bridge = f"""
from gi.repository import Gimp, Gio

image = Gimp.Image.new({WIDTH}, {HEIGHT}, Gimp.ImageBaseType.RGB)
try:
    for layer_name, layer_path in {layer_data!r}:
        layer = Gimp.file_load_layer(
            Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(layer_path)
        )
        if layer is None:
            raise RuntimeError("GIMP could not load SVG layer: " + layer_path)
        layer.set_name(layer_name)
        if not image.insert_layer(layer, None, 0):
            raise RuntimeError("GIMP could not insert layer: " + layer_name)

    for destination in ({str(xcf_path.resolve())!r}, {str(png_path.resolve())!r}):
        if not Gimp.file_save(
            Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(destination)
        ):
            raise RuntimeError("GIMP failed to save: " + destination)
        print("SAVED:" + destination)
finally:
    image.delete()

print("MOCKUP_SUCCESS")
"""
        bridge_path = temp_dir / "create_in_gimp.py"
        bridge_path.write_text(bridge, encoding="utf-8")
        command = gimp_command() + [
            "--new-instance",
            "--no-interface",
            "--no-splash",
            "--no-data",
            "--no-fonts",
            "--no-shm",
            "--batch-interpreter=python-fu-eval",
            "-b",
            f"exec(open({str(bridge_path)!r}, encoding='utf-8').read())",
            "--quit",
        ]
        return_code, output = run_gimp(command)
        if return_code != 0 or "MOCKUP_SUCCESS" not in output:
            raise RuntimeError(
                "GIMP did not complete the mockup.\n"
                f"Command exited with {return_code}.\n{output}"
            )

    for path in (xcf_path, png_path):
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError(f"GIMP reported success but did not create {path}")
    return xcf_path, png_path


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create an editable T-shirt mockup with GIMP 3."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("mockup-output"),
        help="Directory for the XCF and PNG files (default: ./mockup-output)",
    )
    parser.add_argument("--shirt-color", default="#f1eee5", help="T-shirt hex color")
    parser.add_argument("--print-color", default="#294b42", help="Chest print hex color")
    parser.add_argument("--brand", default="NOMA", help="Brand text on the chest")
    args = parser.parse_args()
    try:
        xcf_path, png_path = run(
            args.output_dir.expanduser().resolve(),
            args.shirt_color,
            args.print_color,
            args.brand,
        )
    except (OSError, RuntimeError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(f"Created editable GIMP file: {xcf_path}")
    print(f"Created PNG preview:       {png_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
