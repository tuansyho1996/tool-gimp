#!/usr/bin/env python3
"""Shared GIMP batch helpers and artwork for the T-shirt mockup engine."""

from __future__ import annotations

import base64
import mimetypes
import os
import re
import shutil
import signal
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, UnidentifiedImageError

WIDTH = 1600
HEIGHT = 1200
PRINT_X = 700
PRINT_Y = 440
PRINT_WIDTH = 240
PRINT_HEIGHT = 250
TEMPLATES = {
    "white-shirt": ("t-shirt", "#f1eee5"),
    "black-shirt": ("t-shirt", "#282a2b"),
    "hoodie": ("hoodie", "#b9b3a8"),
}
SUPPORTED_ARTWORK = {".png", ".jpg", ".jpeg"}


def validate_color(color: str) -> str:
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise ValueError(f"Invalid color {color!r}; use a six-digit hex color such as #f1eee5.")
    return color.lower()


def svg(contents: str, width: int = WIDTH, height: int = HEIGHT) -> str:
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" '
        f'height="{height}" viewBox="0 0 {width} {height}">{contents}</svg>'
    )


def background_svg() -> str:
    return svg(
        """
        <defs>
          <linearGradient id="wall" x2="0" y2="1">
            <stop stop-color="#faf7ef"/>
            <stop offset="1" stop-color="#eee7da"/>
          </linearGradient>
        </defs>
        <rect width="1600" height="1200" fill="url(#wall)"/>
        <circle cx="820" cy="530" r="520" fill="#e7cda9" opacity=".12"/>
        <path d="M0 1015H1600V1200H0Z" fill="#e8dfcf"/>
        <path d="M0 1015H1600" stroke="#ddd2bf" stroke-width="2"/>
        <ellipse cx="820" cy="1052" rx="430" ry="55" fill="#544537" opacity=".14"/>
        <ellipse cx="820" cy="1058" rx="350" ry="34" fill="#544537" opacity=".10"/>
        """
    )


def garment_svg(color: str, kind: str) -> str:
    color = validate_color(color)
    if kind not in {"t-shirt", "hoodie"}:
        raise ValueError(f"Unknown garment kind: {kind}")
    hood = ""
    hoodie_details = ""
    if kind == "hoodie":
        hood = """
          <path d="M706 250Q681 197 700 145Q724 82 820 78
                   Q916 82 940 145Q959 197 934 250
                   Q875 284 820 280Q765 284 706 250Z"
                fill="url(#cloth)" stroke="#d1cbbb" stroke-width="5"/>
        """
        hoodie_details = """
          <path d="M785 261Q779 336 756 380M855 261Q861 336 884 380"
                fill="none" stroke="#d1cbbb" stroke-width="7" stroke-linecap="round"/>
          <path d="M690 790Q820 760 950 790L985 895Q820 930 655 895Z"
                fill="none" stroke="#d1cbbb" stroke-width="6"/>
          <path d="M690 792Q820 765 950 792" fill="none" stroke="#fff" stroke-width="3" opacity=".35"/>
        """
    body = """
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
    """
    collar = """
      <path d="M704 244Q820 316 936 244" fill="none" stroke="#d4cfbf" stroke-width="34"/>
      <path d="M710 238Q820 302 930 238" fill="none" stroke="{color}" stroke-width="24"/>
    """.format(color=color)
    return svg(
        f"""
        <defs>
          <linearGradient id="shirt" x1="0" x2="1">
            <stop stop-color="{color}"/>
            <stop offset=".18" stop-color="#ffffff" stop-opacity=".18"/>
            <stop offset=".72" stop-color="{color}" stop-opacity=".98"/>
            <stop offset="1" stop-color="{color}" stop-opacity=".9"/>
          </linearGradient>
          <radialGradient id="cloth">
            <stop stop-color="#ffffff" stop-opacity=".16"/>
            <stop offset="1" stop-color="{color}" stop-opacity=".9"/>
          </radialGradient>
        </defs>
        {hood}
        {body}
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
        {collar}
        <path d="M691 1010Q820 1040 949 1010" fill="none" stroke="#d4cfbf" stroke-width="18"/>
        <path d="M503 328L604 530M1137 328L1036 530"
              fill="none" stroke="#d4cfbf" stroke-width="12"/>
        {hoodie_details}
        """
    )


def print_mask_svg() -> str:
    return svg(
        f"""
        <rect width="{WIDTH}" height="{HEIGHT}" fill="#000000"/>
        <rect x="{PRINT_X}" y="{PRINT_Y}" width="{PRINT_WIDTH}" height="{PRINT_HEIGHT}"
              rx="24" fill="#ffffff"/>
        """
    )


def sample_artwork_svg() -> str:
    return svg(
        """
        <circle cx="300" cy="250" r="220" fill="#f3ead6"/>
        <circle cx="300" cy="250" r="202" fill="none" stroke="#294b42" stroke-width="5"/>
        <circle cx="300" cy="183" r="47" fill="#d98758"/>
        <path d="M268 184Q300 143 332 184Q300 225 268 184Z" fill="#526f58"/>
        <path d="M300 182V235" stroke="#526f58" stroke-width="7"/>
        <text x="300" y="302" text-anchor="middle" fill="#294b42"
              font-family="DejaVu Sans, sans-serif" font-size="54" letter-spacing="8">NOMA</text>
        <text x="300" y="343" text-anchor="middle" fill="#294b42"
              font-family="DejaVu Sans, sans-serif" font-size="18" letter-spacing="5">DAILY GOODS</text>
        """,
        width=600,
        height=500,
    )


def second_sample_artwork_svg() -> str:
    return svg(
        """
        <circle cx="300" cy="250" r="220" fill="#e6e9df"/>
        <circle cx="300" cy="250" r="202" fill="none" stroke="#30495d" stroke-width="5"/>
        <circle cx="300" cy="165" r="38" fill="#d98758"/>
        <path d="M92 300L210 183L270 247L338 158L510 300Z" fill="#526f58"/>
        <path d="M208 183L238 211L210 202L195 212Z" fill="#f3ead6"/>
        <path d="M338 158L377 204L341 191L314 216Z" fill="#f3ead6"/>
        <text x="300" y="350" text-anchor="middle" fill="#30495d"
              font-family="DejaVu Sans, sans-serif" font-size="35" letter-spacing="7">OUTSIDE</text>
        <text x="300" y="382" text-anchor="middle" fill="#30495d"
              font-family="DejaVu Sans, sans-serif" font-size="14" letter-spacing="4">TAKE THE LONG WAY</text>
        """,
        width=600,
        height=500,
    )


def gimp_command() -> list[str]:
    executable = shutil.which("gimp")
    if executable:
        return [executable]
    flatpak = shutil.which("flatpak")
    if flatpak:
        return [flatpak, "run", "--command=gimp", "org.gimp.GIMP"]
    raise RuntimeError("GIMP 3 was not found. Install it or make `gimp` available on PATH.")


def run_gimp(code: str, temp_dir: Path) -> None:
    script_path = temp_dir / "mockup_batch.py"
    script_path.write_text(code, encoding="utf-8")
    command = gimp_command() + [
        "--new-instance",
        "--no-interface",
        "--no-splash",
        "--no-data",
        "--no-fonts",
        "--no-shm",
        "--batch-interpreter=python-fu-eval",
        "-b",
        f"exec(open({str(script_path)!r}, encoding='utf-8').read())",
        "--quit",
    ]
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
    if process.returncode != 0 or "MOCKUP_SUCCESS" not in output:
        raise RuntimeError(
            "GIMP did not complete the mockup operation.\n"
            f"Command exited with {process.returncode}.\n{output}"
        )


def _file_check(paths: list[Path]) -> None:
    for path in paths:
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError(f"GIMP reported success but did not create {path}")


def initialize_assets(root: Path, overwrite: bool = False) -> list[Path]:
    """Create missing editable templates, sample artwork, and print mask."""
    templates_dir = root / "templates"
    artwork_dir = root / "artworks"
    masks_dir = root / "masks"
    for directory in (templates_dir, artwork_dir, masks_dir):
        directory.mkdir(parents=True, exist_ok=True)

    template_paths = {
        name: templates_dir / f"{name}.xcf" for name in TEMPLATES
    }
    artwork_path = artwork_dir / "design-001.png"
    second_artwork_path = artwork_dir / "design-002.png"
    mask_path = masks_dir / "print-area.png"
    all_paths = [*template_paths.values(), artwork_path, second_artwork_path, mask_path]
    needed = [
        path for path in all_paths
        if overwrite or not path.is_file() or path.stat().st_size == 0
    ]
    if not needed:
        return all_paths

    with tempfile.TemporaryDirectory(prefix=".mockup-engine-", dir=root) as temp:
        temp_dir = Path(temp)
        layer_sources: dict[str, Path] = {}
        for key, source in (
            ("background", background_svg()),
            ("mask", print_mask_svg()),
            ("artwork", sample_artwork_svg()),
            ("artwork-002", second_sample_artwork_svg()),
        ):
            source_path = temp_dir / f"{key}.svg"
            source_path.write_text(source, encoding="utf-8")
            layer_sources[key] = source_path
        garment_sources: dict[str, Path] = {}
        for name, (kind, color) in TEMPLATES.items():
            path = temp_dir / f"{name}.svg"
            path.write_text(garment_svg(color, kind), encoding="utf-8")
            garment_sources[name] = path

        creates = []
        for name, destination in template_paths.items():
            if destination in needed:
                creates.append((name, str(destination), str(garment_sources[name])))
        assets = []
        if mask_path in needed:
            assets.append((str(mask_path), str(layer_sources["mask"]), "Print area mask", WIDTH, HEIGHT))
        if artwork_path in needed:
            assets.append((str(artwork_path), str(layer_sources["artwork"]), "Sample artwork", 600, 500))
        if second_artwork_path in needed:
            assets.append((str(second_artwork_path), str(layer_sources["artwork-002"]), "Sample artwork 002", 600, 500))
        code = f"""
from gi.repository import Gimp, Gio

def load_layer(image, path, name):
    layer = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(path))
    if layer is None:
        raise RuntimeError("GIMP could not load SVG layer: " + path)
    layer.set_name(name)
    if not image.insert_layer(layer, None, 0):
        raise RuntimeError("GIMP could not insert layer: " + name)
    return layer

for template_name, destination, garment_svg in {creates!r}:
    image = Gimp.Image.new({WIDTH}, {HEIGHT}, Gimp.ImageBaseType.RGB)
    try:
        load_layer(image, {str(layer_sources["background"])!r}, "Studio background")
        load_layer(image, garment_svg, "Garment")
        if template_name == "hoodie":
            image.get_layers()[0].set_name("Hoodie garment, hood, pocket, and seams")
        if not Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(destination)):
            raise RuntimeError("GIMP failed to save template: " + destination)
    finally:
        image.delete()

for destination, source, name, width, height in {assets!r}:
    image = Gimp.Image.new(width, height, Gimp.ImageBaseType.RGB)
    try:
        load_layer(image, source, name)
        if not Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(destination)):
            raise RuntimeError("GIMP failed to save asset: " + destination)
    finally:
        image.delete()

print("MOCKUP_SUCCESS")
"""
        run_gimp(code, temp_dir)
    _file_check(needed)
    return all_paths


def create_template(
    destination: Path,
    kind: str,
    color: str,
    overwrite: bool = True,
) -> Path:
    if destination.exists() and not overwrite:
        raise FileExistsError(destination)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".mockup-template-", dir=destination.parent) as temp:
        temp_dir = Path(temp)
        background_path = temp_dir / "background.svg"
        garment_path = temp_dir / "garment.svg"
        background_path.write_text(background_svg(), encoding="utf-8")
        garment_path.write_text(garment_svg(color, kind), encoding="utf-8")
        code = f"""
from gi.repository import Gimp, Gio
image = Gimp.Image.new({WIDTH}, {HEIGHT}, Gimp.ImageBaseType.RGB)
try:
    for path, name in (({str(background_path)!r}, "Studio background"),
                       ({str(garment_path)!r}, "Garment")):
        layer = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(path))
        if layer is None:
            raise RuntimeError("GIMP could not load SVG layer: " + path)
        layer.set_name(name)
        if not image.insert_layer(layer, None, 0):
            raise RuntimeError("GIMP could not insert layer: " + name)
    if not Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path({str(destination.resolve())!r})):
        raise RuntimeError("GIMP failed to save template: " + {str(destination.resolve())!r})
finally:
    image.delete()
print("MOCKUP_SUCCESS")
"""
        run_gimp(code, temp_dir)
    _file_check([destination])
    return destination


def image_dimensions(path: Path) -> tuple[int, int]:
    try:
        with Image.open(path) as image:
            if image.format not in {"PNG", "JPEG"}:
                raise ValueError(f"Image must be PNG or JPEG: {path.name}")
            width, height = image.size
    except (OSError, UnidentifiedImageError) as error:
        raise ValueError(
            f"Could not read PNG/JPEG dimensions from {path.name}: {error}"
        ) from error
    if width <= 0 or height <= 0:
        raise ValueError(f"Image has invalid dimensions: {path.name}")
    return width, height


def image_mime_type(path: Path) -> str:
    try:
        with Image.open(path) as image:
            image_format = image.format
    except (OSError, UnidentifiedImageError) as error:
        raise ValueError(f"Could not read image format from {path.name}") from error
    if image_format == "PNG":
        return "image/png"
    if image_format == "JPEG":
        return "image/jpeg"
    raise ValueError(f"Artwork must be a PNG or JPEG image: {path.name}")


def overlay_svg(
    artwork: Path,
    width: int = WIDTH,
    height: int = HEIGHT,
    mask_path: Path | None = None,
    placement: tuple[float, float, float, float] = (43.75, 36.67, 15, 20.83),
) -> str:
    extension = artwork.suffix.lower()
    if extension not in SUPPORTED_ARTWORK:
        raise ValueError(
            f"Unsupported artwork format {extension!r}; use PNG or JPEG artwork."
        )
    mime_type = image_mime_type(artwork)
    if mimetypes.guess_type(artwork.name)[0] != mime_type:
        raise ValueError(f"Artwork extension does not match image format: {artwork.name}")
    left, top, placement_width, placement_height = placement
    if (
        not all(0 <= value <= 100 for value in placement)
        or placement_width == 0
        or placement_height == 0
        or left + placement_width > 100
        or top + placement_height > 100
    ):
        raise ValueError("Print placement percentages must fit within the shirt image.")
    encoded = base64.b64encode(artwork.read_bytes()).decode("ascii")
    x = width * left / 100
    y = height * top / 100
    print_width = width * placement_width / 100
    print_height = height * placement_height / 100
    if mask_path:
        if mask_path.suffix.lower() != ".png":
            raise ValueError("Custom print masks must be PNG images.")
        if image_mime_type(mask_path) != "image/png":
            raise ValueError("Custom print masks must be PNG images.")
        mask_width, mask_height = image_dimensions(mask_path)
        if (mask_width, mask_height) != (width, height):
            raise ValueError(
                f"Print mask must match the shirt image size ({width}x{height})."
            )
        mask_encoded = base64.b64encode(mask_path.read_bytes()).decode("ascii")
        printable = f"""
        <defs>
          <mask id="print-mask" maskUnits="userSpaceOnUse" x="0" y="0"
                width="{width}" height="{height}" style="mask-type:luminance">
            <rect width="{width}" height="{height}" fill="#000000"/>
            <image x="0" y="0" width="{width}" height="{height}"
                   href="data:image/png;base64,{mask_encoded}"/>
          </mask>
        </defs>
        <image x="{x}" y="{y}" width="{print_width}" height="{print_height}"
               href="data:{mime_type};base64,{encoded}" preserveAspectRatio="xMidYMid meet"
               mask="url(#print-mask)"/>
        """
        return svg(printable, width, height)
    return svg(
        f"""
        <defs>
          <clipPath id="print-area">
            <rect x="{x}" y="{y}" width="{print_width}" height="{print_height}" rx="24"/>
          </clipPath>
        </defs>
        <image x="{x}" y="{y}" width="{print_width}" height="{print_height}"
               href="data:{mime_type};base64,{encoded}" preserveAspectRatio="xMidYMid meet"
               clip-path="url(#print-area)"/>
        """,
        width,
        height,
    )


def render_mockup(
    template: Path,
    artwork: Path,
    output: Path,
    mask_path: Path | None = None,
    placement: tuple[float, float, float, float] = (43.75, 36.67, 15, 20.83),
) -> Path:
    if not template.is_file():
        raise FileNotFoundError(f"Template not found: {template}")
    if not artwork.is_file():
        raise FileNotFoundError(f"Artwork not found: {artwork}")
    if mask_path and not mask_path.is_file():
        raise FileNotFoundError(f"Print mask not found: {mask_path}")
    width, height = (
        image_dimensions(template)
        if template.suffix.lower() in {".png", ".jpg", ".jpeg"}
        else (WIDTH, HEIGHT)
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    overlay = overlay_svg(artwork, width, height, mask_path, placement)
    with tempfile.TemporaryDirectory(prefix=".mockup-render-", dir=output.parent) as temp:
        temp_dir = Path(temp)
        overlay_path = temp_dir / "artwork-overlay.svg"
        overlay_path.write_text(overlay, encoding="utf-8")
        code = f"""
from gi.repository import Gimp, Gio
image = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, Gio.File.new_for_path({str(template.resolve())!r}))
if image is None:
    raise RuntimeError("GIMP could not open template: " + {str(template.resolve())!r})
try:
    artwork = Gimp.file_load_layer(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path({str(overlay_path)!r}))
    if artwork is None:
        raise RuntimeError("GIMP could not load artwork overlay")
    artwork.set_name("Artwork: {artwork.stem}")
    if not image.insert_layer(artwork, None, 0):
        raise RuntimeError("GIMP could not insert artwork layer")
    if not Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path({str(output.resolve())!r})):
        raise RuntimeError("GIMP failed to save mockup: " + {str(output.resolve())!r})
finally:
    image.delete()
print("MOCKUP_SUCCESS")
"""
        run_gimp(code, temp_dir)
    _file_check([output])
    return output
