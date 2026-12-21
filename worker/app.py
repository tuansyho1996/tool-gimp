#!/usr/bin/env python3
"""Local HTTP worker that composites uploads using GIMP."""

from __future__ import annotations

import asyncio
from collections import Counter
from io import BytesIO
import json
import math
import os
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import (
    Image,
    ImageChops,
    ImageDraw,
    ImageFilter,
    ImageOps,
    ImageStat,
    UnidentifiedImageError,
)

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

from mockup_engine import (  # noqa: E402
    TEMPLATES,
    create_template,
    image_dimensions,
    initialize_assets,
    render_mockup,
    validate_color,
)

MAX_UPLOAD_BYTES = 16 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
RENDER_SLOT = asyncio.Semaphore(1)
CUSTOM_TEMPLATES_DIR = PROJECT_ROOT / "templates" / "custom"
COLOR_MASK_FILENAME = "shirt-color-mask.png"

app = FastAPI(title="T-shirt Mockup Worker", docs_url=None, redoc_url=None)


class AutomaticMaskError(ValueError):
    """Raised when a shirt cannot be separated from its photo background."""


async def save_upload(
    upload: UploadFile,
    destination: Path,
    png_only: bool = False,
) -> Path:
    contents = await upload.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Each upload must be 16 MB or smaller.")
    try:
        with Image.open(BytesIO(contents)) as image:
            image_format = image.format
            width, height = image.size
            if width * height > MAX_IMAGE_PIXELS:
                raise HTTPException(
                    status_code=413,
                    detail="Images must be 24 megapixels or smaller.",
                )
            if png_only:
                if image_format != "PNG":
                    raise HTTPException(
                        status_code=400,
                        detail="The print-area mask must be a PNG image.",
                    )
                destination.write_bytes(contents)
                return destination
            image.load()
            oriented = ImageOps.exif_transpose(image)
            mode = "RGBA" if "A" in oriented.getbands() or "transparency" in oriented.info else "RGB"
            oriented.convert(mode).save(destination, format="PNG")
    except UnidentifiedImageError as error:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Could not decode {upload.filename or 'image'}. "
                "Try exporting it as PNG or JPEG."
            ),
        ) from error
    except OSError as error:
        raise HTTPException(
            status_code=400,
            detail=f"Could not read {upload.filename or 'image'}: {error}",
        ) from error
    return destination


def create_automatic_color_mask(image_path: Path) -> Image.Image:
    with Image.open(image_path) as source:
        source.load()
        if "A" in source.getbands():
            alpha = source.getchannel("A")
            if alpha.getextrema()[0] < 255:
                mask = alpha.copy()
            else:
                mask = None
        else:
            mask = None

        if mask is None:
            image = source.convert("RGB")
            width, height = image.size
            stride = max(1, min(width, height) // 128)
            border_samples = []
            for x in range(0, width, stride):
                border_samples.extend((image.getpixel((x, 0)), image.getpixel((x, height - 1))))
            for y in range(0, height, stride):
                border_samples.extend((image.getpixel((0, y)), image.getpixel((width - 1, y))))
            background_colors = [
                (red + 8, green + 8, blue + 8)
                for (red, green, blue), _ in Counter(
                    tuple(min(255, channel // 16 * 16) for channel in sample)
                    for sample in border_samples
                ).most_common(8)
            ]
            if not background_colors:
                raise AutomaticMaskError("Could not sample the shirt photo background.")

            channels = image.split()
            nearest_background = Image.new("L", image.size, 255)
            for color in background_colors:
                distance = Image.new("L", image.size, 0)
                for channel, background_value in zip(channels, color):
                    channel_distance = ImageChops.difference(
                        channel,
                        Image.new("L", image.size, background_value),
                    )
                    distance = ImageChops.lighter(distance, channel_distance)
                nearest_background = ImageChops.darker(nearest_background, distance)
            mask = nearest_background.point(
                lambda distance: 0
                if distance <= 18
                else min(255, (distance - 18) * 255 // 18)
            )

    covered_pixels = sum(mask.histogram()[1:])
    coverage = covered_pixels / (mask.width * mask.height)
    if not 0.01 <= coverage <= 0.95:
        raise AutomaticMaskError(
            "Could not automatically identify the shirt. Use a front-facing photo "
            "with a clear, contrasting background or a transparent PNG."
        )
    return mask


def recolor_custom_shirt(
    shirt_path: Path,
    mask_path: Path,
    destination: Path,
    color: str,
) -> None:
    with Image.open(shirt_path) as image:
        original = image.convert("RGBA")
    with Image.open(mask_path) as image:
        mask = image.convert("L")
    if original.size != mask.size:
        raise ValueError("The saved shirt color mask does not match the template image.")

    rgb = original.convert("RGB")
    luminance = ImageOps.grayscale(rgb)
    normalized_luminance = ImageOps.autocontrast(luminance, cutoff=1, mask=mask)
    shade = normalized_luminance.point(lambda value: 64 + value * 191 // 255)
    color_channels = tuple(
        ImageChops.multiply(
            shade,
            Image.new("L", rgb.size, int(color[index : index + 2], 16)),
        )
        for index in (1, 3, 5)
    )
    tinted = Image.merge("RGB", color_channels)
    recolored = Image.composite(tinted, rgb, mask).convert("RGBA")
    recolored.putalpha(original.getchannel("A"))
    recolored.save(destination, format="PNG")


def fit_artwork_to_folds(
    shirt_path: Path,
    artwork_path: Path,
    destination: Path,
    placement: tuple[float, float, float, float],
    strength: float = 0.75,
) -> None:
    if not math.isfinite(strength) or not 0 <= strength <= 1.5:
        raise ValueError("Fabric-fit strength must be between 0 and 1.5.")

    with Image.open(artwork_path) as image:
        artwork = image.convert("RGBA")
    if strength == 0:
        artwork.save(destination, format="PNG")
        return

    left, top, placement_width, placement_height = placement
    with Image.open(shirt_path) as image:
        shirt_width, shirt_height = image.size
        garment_luminance = ImageOps.grayscale(image.convert("RGB")).filter(
            ImageFilter.GaussianBlur(radius=max(1, min(shirt_width, shirt_height) * 0.003))
        )
    target_width = shirt_width * placement_width / 100
    target_height = shirt_height * placement_height / 100
    scale = min(target_width / artwork.width, target_height / artwork.height)
    artwork_width = max(1, round(artwork.width * scale))
    artwork_height = max(1, round(artwork.height * scale))
    artwork = artwork.resize(
        (artwork_width, artwork_height),
        Image.Resampling.LANCZOS,
    )

    display_left = shirt_width * left / 100 + (target_width - artwork_width) / 2
    display_top = shirt_height * top / 100 + (target_height - artwork_height) / 2
    columns = max(2, min(24, artwork_width // 12))
    rows = max(2, min(24, artwork_height // 12))
    x_nodes = [round(index * artwork_width / columns) for index in range(columns + 1)]
    y_nodes = [round(index * artwork_height / rows) for index in range(rows + 1)]
    sample_radius = max(1, round(min(target_width, target_height) / 32))
    max_displacement = max(
        1,
        min(artwork_width / columns, artwork_height / rows) * 0.35,
    )

    def shirt_luminance(x: float, y: float) -> int:
        sample_x = min(shirt_width - 1, max(0, round(display_left + x)))
        sample_y = min(shirt_height - 1, max(0, round(display_top + y)))
        return garment_luminance.getpixel((sample_x, sample_y))

    displacements: list[list[tuple[float, float]]] = []
    for y in y_nodes:
        row = []
        for x in x_nodes:
            gradient_x = (
                shirt_luminance(x + sample_radius, y)
                - shirt_luminance(x - sample_radius, y)
            ) / (2 * sample_radius)
            gradient_y = (
                shirt_luminance(x, y + sample_radius)
                - shirt_luminance(x, y - sample_radius)
            ) / (2 * sample_radius)
            edge_scale = min(
                1,
                x / max(1, artwork_width / columns),
                (artwork_width - x) / max(1, artwork_width / columns),
                y / max(1, artwork_height / rows),
                (artwork_height - y) / max(1, artwork_height / rows),
            )
            row.append(
                (
                    max(
                        -max_displacement,
                        min(max_displacement, -gradient_x * strength * edge_scale),
                    ),
                    max(
                        -max_displacement,
                        min(max_displacement, -gradient_y * strength * edge_scale),
                    ),
                )
            )
        displacements.append(row)

    mesh = []
    for row in range(rows):
        for column in range(columns):
            x0, x1 = x_nodes[column], x_nodes[column + 1]
            y0, y1 = y_nodes[row], y_nodes[row + 1]
            top_left = displacements[row][column]
            bottom_left = displacements[row + 1][column]
            bottom_right = displacements[row + 1][column + 1]
            top_right = displacements[row][column + 1]
            mesh.append(
                (
                    (x0, y0, x1, y1),
                    (
                        x0 + top_left[0],
                        y0 + top_left[1],
                        x0 + bottom_left[0],
                        y1 + bottom_left[1],
                        x1 + bottom_right[0],
                        y1 + bottom_right[1],
                        x1 + top_right[0],
                        y0 + top_right[1],
                    ),
                )
            )

    warped = artwork.transform(
        artwork.size,
        Image.Transform.MESH,
        mesh,
        resample=Image.Resampling.BICUBIC,
    )
    crop_box = (
        max(0, math.floor(display_left)),
        max(0, math.floor(display_top)),
        min(shirt_width, math.ceil(display_left + artwork_width)),
        min(shirt_height, math.ceil(display_top + artwork_height)),
    )
    lighting = garment_luminance.crop(crop_box).resize(
        artwork.size,
        Image.Resampling.LANCZOS,
    )
    average_luminance = max(1, ImageStat.Stat(lighting).mean[0])
    lighting_lut = [
        round(
            255
            * max(
                0.55,
                min(
                    1,
                    1
                    + ((value - average_luminance) / average_luminance) * 0.35 * strength,
                ),
            )
        )
        for value in range(256)
    ]
    lighting = lighting.point(lighting_lut)
    shaded = Image.merge(
        "RGB",
        tuple(
            ImageChops.multiply(channel, lighting)
            for channel in warped.convert("RGB").split()
        ),
    ).convert("RGBA")
    shaded.putalpha(warped.getchannel("A"))
    shaded.save(destination, format="PNG")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def validate_placement(
    left: float,
    top: float,
    width: float,
    height: float,
) -> tuple[float, float, float, float]:
    if not all(0 <= value <= 100 for value in (left, top, width, height)):
        raise HTTPException(status_code=400, detail="Print placement values must be 0–100%.")
    if width == 0 or height == 0 or left + width > 100 or top + height > 100:
        raise HTTPException(
            status_code=400,
            detail="Print placement must fit within the shirt image.",
        )
    return left, top, width, height


def custom_template_paths(template_id: str) -> tuple[Path, Path, Path, dict]:
    if not re.fullmatch(r"[a-f0-9]{32}", template_id):
        raise HTTPException(status_code=400, detail="Invalid custom template ID.")
    directory = CUSTOM_TEMPLATES_DIR / template_id
    metadata_path = directory / "template.json"
    shirt_path = directory / "shirt.png"
    mask_path = directory / "print-mask.png"
    if not metadata_path.is_file() or not shirt_path.is_file() or not mask_path.is_file():
        raise HTTPException(status_code=404, detail="Custom template was not found.")
    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=500, detail="Could not read the saved template.") from error
    return shirt_path, mask_path, directory, metadata


def next_mockup_output() -> Path:
    output_dir = PROJECT_ROOT / "output"
    output_dir.mkdir(parents=True, exist_ok=True)
    numbers = (
        int(match.group(1))
        for path in output_dir.glob("mockup-*.png")
        if (match := re.fullmatch(r"mockup-(\d+)\.png", path.name))
    )
    return output_dir / f"mockup-{max(numbers, default=0) + 1:03d}.png"


@app.get("/templates")
async def list_custom_templates() -> dict[str, list[dict]]:
    if not CUSTOM_TEMPLATES_DIR.exists():
        return {"templates": []}
    templates = []
    async with RENDER_SLOT:
        for template_dir in sorted(CUSTOM_TEMPLATES_DIR.iterdir()):
            if not template_dir.is_dir() or template_dir.name.startswith("."):
                continue
            metadata_path = template_dir / "template.json"
            shirt_path = template_dir / "shirt.png"
            color_mask_path = template_dir / COLOR_MASK_FILENAME
            if not metadata_path.is_file():
                continue
            try:
                metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
                if metadata.get("can_recolor") is not False and not color_mask_path.is_file():
                    try:
                        color_mask = await asyncio.to_thread(
                            create_automatic_color_mask,
                            shirt_path,
                        )
                    except AutomaticMaskError as error:
                        metadata["can_recolor"] = False
                        metadata["color_mask_error"] = str(error)
                    else:
                        color_mask.save(color_mask_path, format="PNG")
                        metadata["can_recolor"] = True
                        metadata.pop("color_mask_error", None)
                    metadata_path.write_text(
                        json.dumps(metadata, indent=2),
                        encoding="utf-8",
                    )
                templates.append(metadata)
            except (OSError, json.JSONDecodeError) as error:
                raise HTTPException(
                    status_code=500,
                    detail=f"Could not read saved template {template_dir.name}.",
                ) from error
    return {"templates": templates}


@app.post("/templates")
async def create_custom_template(
    name: str = Form(...),
    shirt_image: UploadFile = File(...),
    left: float = Form(...),
    top: float = Form(...),
    width: float = Form(...),
    height: float = Form(...),
) -> dict:
    template_name = name.strip()
    if not template_name or len(template_name) > 60:
        raise HTTPException(
            status_code=400,
            detail="Template name must be between 1 and 60 characters.",
        )
    placement = validate_placement(left, top, width, height)
    if shirt_image.filename is None:
        raise HTTPException(status_code=400, detail="Choose a shirt photo.")

    CUSTOM_TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)
    template_id = uuid.uuid4().hex
    staging_dir = CUSTOM_TEMPLATES_DIR / f".creating-{template_id}"
    destination_dir = CUSTOM_TEMPLATES_DIR / template_id

    async with RENDER_SLOT:
        try:
            with tempfile.TemporaryDirectory(
                prefix=".new-template-",
                dir=PROJECT_ROOT,
            ) as temporary_directory:
                work_dir = Path(temporary_directory)
                shirt_path = await save_upload(shirt_image, work_dir / "shirt.png")
                image_width, image_height = image_dimensions(shirt_path)
                x1 = min(image_width - 1, int(image_width * left / 100))
                y1 = min(image_height - 1, int(image_height * top / 100))
                x2 = min(image_width, round(image_width * (left + width) / 100))
                y2 = min(image_height, round(image_height * (top + height) / 100))
                x2 = max(x1 + 1, x2)
                y2 = max(y1 + 1, y2)

                mask = Image.new("L", (image_width, image_height), 0)
                radius = min(x2 - x1, y2 - y1) // 12
                ImageDraw.Draw(mask).rounded_rectangle(
                    (x1, y1, x2 - 1, y2 - 1),
                    radius=radius,
                    fill=255,
                )

                try:
                    color_mask = await asyncio.to_thread(
                        create_automatic_color_mask,
                        shirt_path,
                    )
                except AutomaticMaskError as error:
                    color_mask = None
                    color_mask_error = str(error)
                else:
                    color_mask_error = None

                staging_dir.mkdir()
                shutil.copyfile(shirt_path, staging_dir / "shirt.png")
                mask.save(staging_dir / "print-mask.png", format="PNG")
                if color_mask is not None:
                    color_mask.save(staging_dir / COLOR_MASK_FILENAME, format="PNG")
                metadata = {
                    "id": template_id,
                    "name": template_name,
                    "width": image_width,
                    "height": image_height,
                    "can_recolor": color_mask is not None,
                    "placement": {
                        "left": left,
                        "top": top,
                        "width": width,
                        "height": height,
                    },
                }
                if color_mask_error:
                    metadata["color_mask_error"] = color_mask_error
                (staging_dir / "template.json").write_text(
                    json.dumps(metadata, indent=2),
                    encoding="utf-8",
                )
                os.replace(staging_dir, destination_dir)
        except HTTPException:
            raise
        except (OSError, ValueError) as error:
            shutil.rmtree(staging_dir, ignore_errors=True)
            raise HTTPException(
                status_code=500,
                detail=f"Could not create the template mask: {error}",
            ) from error
        finally:
            await shirt_image.close()
    return metadata


@app.post("/mockup")
async def create_mockup(
    artwork: UploadFile = File(...),
    template: str = Form("white-shirt"),
    left: float | None = Form(None),
    top: float | None = Form(None),
    width: float | None = Form(None),
    height: float | None = Form(None),
    save_to_output: bool = Form(False),
    color: str | None = Form(None),
    fabric_fit: bool = Form(True),
    fabric_strength: float = Form(0.75),
) -> Response:
    if not math.isfinite(fabric_strength) or not 0 <= fabric_strength <= 1.5:
        raise HTTPException(
            status_code=400,
            detail="Fabric-fit strength must be between 0 and 1.5.",
        )
    if template in TEMPLATES:
        custom = False
        garment_kind, default_color = TEMPLATES[template]
        template_path = PROJECT_ROOT / "templates" / f"{template}.xcf"
        mask_path = None
        default_placement = (43.75, 36.67, 15, 20.83)
        try:
            selected_color = validate_color(color) if color is not None else None
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
    elif template.startswith("custom:"):
        custom = True
        garment_kind = None
        default_color = None
        try:
            selected_color = validate_color(color) if color is not None else None
        except ValueError as error:
            raise HTTPException(status_code=400, detail=str(error)) from error
        shirt_path, mask_path, custom_directory, metadata = custom_template_paths(template[7:])
        template_path = shirt_path
        saved = metadata["placement"]
        default_placement = (
            float(saved["left"]),
            float(saved["top"]),
            float(saved["width"]),
            float(saved["height"]),
        )
    else:
        raise HTTPException(status_code=400, detail="Choose a supported garment template.")
    if artwork.filename is None:
        raise HTTPException(status_code=400, detail="Choose artwork to print.")
    placement_values = (left, top, width, height)
    if all(value is None for value in placement_values):
        placement = default_placement
    elif any(value is None for value in placement_values):
        raise HTTPException(
            status_code=400,
            detail="Provide all four print placement values.",
        )
    else:
        placement = validate_placement(
            float(left),
            float(top),
            float(width),
            float(height),
        )

    async with RENDER_SLOT:
        try:
            with tempfile.TemporaryDirectory(
                prefix=".web-mockup-",
                dir=PROJECT_ROOT,
            ) as temporary_directory:
                work_dir = Path(temporary_directory)
                artwork_path = await save_upload(
                    artwork,
                    work_dir / "artwork.png",
                )
                if not custom:
                    template_path = PROJECT_ROOT / "templates" / f"{template}.xcf"
                    if not template_path.is_file():
                        await asyncio.to_thread(initialize_assets, PROJECT_ROOT)
                    if selected_color and selected_color != default_color:
                        colored_template = work_dir / f"{template}-colored.xcf"
                        await asyncio.to_thread(
                            create_template,
                            colored_template,
                            garment_kind,
                            selected_color,
                        )
                        template_path = colored_template
                elif selected_color:
                    color_mask_path = custom_directory / COLOR_MASK_FILENAME
                    if metadata.get("can_recolor") is False:
                        raise HTTPException(
                            status_code=422,
                            detail=metadata.get(
                                "color_mask_error",
                                "This shirt photo cannot be automatically recolored.",
                            ),
                        )
                    if not color_mask_path.is_file():
                        try:
                            color_mask = await asyncio.to_thread(
                                create_automatic_color_mask,
                                template_path,
                            )
                        except AutomaticMaskError as error:
                            raise HTTPException(status_code=422, detail=str(error)) from error
                        color_mask.save(color_mask_path, format="PNG")
                        metadata["can_recolor"] = True
                        metadata.pop("color_mask_error", None)
                        (custom_directory / "template.json").write_text(
                            json.dumps(metadata, indent=2),
                            encoding="utf-8",
                        )
                    colored_shirt = work_dir / "custom-shirt-colored.png"
                    await asyncio.to_thread(
                        recolor_custom_shirt,
                        template_path,
                        color_mask_path,
                        colored_shirt,
                        selected_color,
                    )
                    template_path = colored_shirt
                if custom and fabric_fit:
                    fitted_artwork = work_dir / "artwork-fold-fit.png"
                    try:
                        await asyncio.to_thread(
                            fit_artwork_to_folds,
                            shirt_path,
                            artwork_path,
                            fitted_artwork,
                            placement,
                            fabric_strength,
                        )
                    except (OSError, ValueError) as error:
                        raise HTTPException(
                            status_code=500,
                            detail=f"Could not fit artwork to shirt folds: {error}",
                        ) from error
                    artwork_path = fitted_artwork
                output_path = (
                    next_mockup_output()
                    if save_to_output
                    else work_dir / "mockup.png"
                )
                try:
                    await asyncio.to_thread(
                        render_mockup,
                        template_path,
                        artwork_path,
                        output_path,
                        mask_path,
                        placement,
                    )
                except (OSError, RuntimeError, ValueError) as error:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Mockup generation failed: {error}",
                    ) from error
                image_bytes = output_path.read_bytes()
        finally:
            await artwork.close()
    headers = {
        "Content-Disposition": f'attachment; filename="{output_path.name}"',
    }
    if selected_color is not None:
        headers["X-Garment-Color"] = selected_color
    if custom:
        headers["X-Fabric-Fit"] = str(fabric_fit).lower()
        headers["X-Fabric-Strength"] = str(fabric_strength)
    if save_to_output:
        headers["X-Mockup-File"] = output_path.relative_to(PROJECT_ROOT).as_posix()
    return Response(
        content=image_bytes,
        media_type="image/png",
        headers=headers,
    )
