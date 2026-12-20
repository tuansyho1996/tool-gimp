#!/usr/bin/env python3
"""Local HTTP worker that composites uploads using GIMP."""

from __future__ import annotations

import asyncio
from io import BytesIO
import json
import os
import re
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))

from mockup_engine import (  # noqa: E402
    TEMPLATES,
    image_dimensions,
    initialize_assets,
    render_mockup,
)

MAX_UPLOAD_BYTES = 16 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
RENDER_SLOT = asyncio.Semaphore(1)
CUSTOM_TEMPLATES_DIR = PROJECT_ROOT / "templates" / "custom"

app = FastAPI(title="T-shirt Mockup Worker", docs_url=None, redoc_url=None)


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
    for template_dir in sorted(CUSTOM_TEMPLATES_DIR.iterdir()):
        if not template_dir.is_dir() or template_dir.name.startswith("."):
            continue
        metadata_path = template_dir / "template.json"
        if not metadata_path.is_file():
            continue
        try:
            templates.append(json.loads(metadata_path.read_text(encoding="utf-8")))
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

                staging_dir.mkdir()
                shutil.copyfile(shirt_path, staging_dir / "shirt.png")
                mask.save(staging_dir / "print-mask.png", format="PNG")
                metadata = {
                    "id": template_id,
                    "name": template_name,
                    "width": image_width,
                    "height": image_height,
                    "placement": {
                        "left": left,
                        "top": top,
                        "width": width,
                        "height": height,
                    },
                }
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
) -> Response:
    if template in TEMPLATES:
        custom = False
        template_path = PROJECT_ROOT / "templates" / f"{template}.xcf"
        mask_path = None
        default_placement = (43.75, 36.67, 15, 20.83)
    elif template.startswith("custom:"):
        custom = True
        shirt_path, mask_path, _, metadata = custom_template_paths(template[7:])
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
    if save_to_output:
        headers["X-Mockup-File"] = output_path.relative_to(PROJECT_ROOT).as_posix()
    return Response(
        content=image_bytes,
        media_type="image/png",
        headers=headers,
    )
