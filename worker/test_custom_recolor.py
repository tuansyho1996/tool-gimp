import asyncio
from io import BytesIO
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageChops, ImageDraw
from starlette.datastructures import UploadFile

from worker.app import (
    AutomaticMaskError,
    create_automatic_color_mask,
    create_mockup,
    fit_artwork_to_folds,
    recolor_custom_shirt,
)


class CustomRecolorTests(unittest.TestCase):
    def test_detects_shirt_and_preserves_background_and_shading(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            directory = Path(temporary_directory)
            shirt_path = directory / "shirt.png"
            mask_path = directory / "mask.png"
            recolored_path = directory / "recolored.png"

            shirt = Image.new("RGB", (100, 100), (24, 24, 24))
            draw = ImageDraw.Draw(shirt)
            draw.rectangle((20, 15, 79, 84), fill=(240, 240, 240))
            draw.rectangle((40, 15, 59, 84), fill=(120, 120, 120))
            shirt.save(shirt_path)

            mask = create_automatic_color_mask(shirt_path)
            mask.save(mask_path)
            recolor_custom_shirt(shirt_path, mask_path, recolored_path, "#ff0000")

            with Image.open(recolored_path) as recolored:
                self.assertGreater(mask.getpixel((30, 50)), 200)
                self.assertLess(mask.getpixel((5, 5)), 20)
                self.assertEqual(recolored.getpixel((5, 5)), (24, 24, 24, 255))
                self.assertGreater(recolored.getpixel((30, 50))[0], 200)
                self.assertGreater(
                    recolored.getpixel((30, 50))[0],
                    recolored.getpixel((50, 50))[0],
                )

    def test_uses_transparency_as_the_garment_mask(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            shirt_path = Path(temporary_directory) / "shirt.png"
            shirt = Image.new("RGBA", (20, 20), (0, 0, 0, 0))
            ImageDraw.Draw(shirt).rectangle((5, 5, 14, 14), fill=(240, 240, 240, 255))
            shirt.save(shirt_path)

            mask = create_automatic_color_mask(shirt_path)

            self.assertEqual(mask.getpixel((10, 10)), 255)
            self.assertEqual(mask.getpixel((0, 0)), 0)

    def test_recolors_a_dark_garment_to_a_visible_color(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            directory = Path(temporary_directory)
            shirt_path = directory / "shirt.png"
            mask_path = directory / "mask.png"
            recolored_path = directory / "recolored.png"

            shirt = Image.new("RGB", (100, 100), (240, 240, 240))
            ImageDraw.Draw(shirt).rectangle((20, 15, 79, 84), fill=(24, 24, 24))
            shirt.save(shirt_path)
            create_automatic_color_mask(shirt_path).save(mask_path)
            recolor_custom_shirt(shirt_path, mask_path, recolored_path, "#00ff00")

            with Image.open(recolored_path) as recolored:
                green = recolored.getpixel((50, 50))
                self.assertGreater(green[1], 40)
                self.assertGreater(green[1], green[0])

    def test_artwork_warp_follows_fabric_luminance_changes(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            directory = Path(temporary_directory)
            shirt_path = directory / "shirt.png"
            artwork_path = directory / "artwork.png"
            flat_path = directory / "flat-fit.png"
            folded_path = directory / "folded-fit.png"

            shirt = Image.new("RGB", (120, 120), (145, 145, 145))
            draw = ImageDraw.Draw(shirt)
            for x in range(20, 101, 12):
                shade = 100 if (x // 12) % 2 else 205
                draw.rectangle((x, 15, x + 5, 105), fill=(shade, shade, shade))
            shirt.save(shirt_path)

            artwork = Image.new("RGBA", (72, 72), (0, 0, 0, 0))
            draw = ImageDraw.Draw(artwork)
            for x in range(0, 72, 8):
                draw.rectangle((x, 0, x + 3, 71), fill=(220, 40, 50, 255))
            artwork.save(artwork_path)

            fit_artwork_to_folds(
                shirt_path,
                artwork_path,
                flat_path,
                (20, 20, 60, 60),
                0,
            )
            fit_artwork_to_folds(
                shirt_path,
                artwork_path,
                folded_path,
                (20, 20, 60, 60),
                1.2,
            )

            with (
                Image.open(artwork_path) as original,
                Image.open(flat_path) as flat,
                Image.open(folded_path) as folded,
            ):
                self.assertIsNone(ImageChops.difference(original, flat).getbbox())
                self.assertIsNotNone(ImageChops.difference(flat, folded).getbbox())
                self.assertEqual(flat.getpixel((0, 30))[3], folded.getpixel((0, 30))[3])

    def test_custom_mockup_passes_recolored_template_to_renderer(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory)
            template_id = "a" * 32
            template_directory = root / template_id
            template_directory.mkdir()
            shirt_path = template_directory / "shirt.png"
            shirt = Image.new("RGB", (100, 100), (24, 24, 24))
            ImageDraw.Draw(shirt).rectangle((20, 15, 79, 84), fill=(240, 240, 240))
            shirt.save(shirt_path)
            create_automatic_color_mask(shirt_path).save(
                template_directory / "shirt-color-mask.png"
            )
            Image.new("L", (100, 100), 255).save(template_directory / "print-mask.png")
            (template_directory / "template.json").write_text(
                json.dumps(
                    {
                        "placement": {
                            "left": 20,
                            "top": 15,
                            "width": 60,
                            "height": 70,
                        }
                    }
                ),
                encoding="utf-8",
            )
            artwork = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
            artwork_bytes = BytesIO()
            artwork.save(artwork_bytes, format="PNG")
            rendered_pixels = {}

            def fake_render(template_path, _artwork_path, output_path, *_args):
                with Image.open(template_path) as rendered_template:
                    rendered_pixels["shirt"] = rendered_template.convert("RGB").getpixel((30, 50))
                    rendered_pixels["background"] = rendered_template.convert("RGB").getpixel((5, 5))
                Path(output_path).write_bytes(b"mockup")

            with (
                patch("worker.app.CUSTOM_TEMPLATES_DIR", root),
                patch("worker.app.render_mockup", side_effect=fake_render),
            ):
                response = asyncio.run(
                    create_mockup(
                        artwork=UploadFile(
                            filename="artwork.png",
                            file=BytesIO(artwork_bytes.getvalue()),
                        ),
                        template=f"custom:{template_id}",
                        left=None,
                        top=None,
                        width=None,
                        height=None,
                        save_to_output=False,
                        color="#ff0000",
                        fabric_fit=True,
                        fabric_strength=0.75,
                    )
                )

            self.assertEqual(response.headers["X-Garment-Color"], "#ff0000")
            self.assertGreater(rendered_pixels["shirt"][0], 200)
            self.assertEqual(rendered_pixels["shirt"][1:], (0, 0))
            self.assertEqual(rendered_pixels["background"], (24, 24, 24))
            self.assertEqual(response.headers["X-Fabric-Fit"], "true")
            self.assertEqual(response.headers["X-Fabric-Strength"], "0.75")

    def test_rejects_a_photo_without_background_contrast(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            shirt_path = Path(temporary_directory) / "shirt.png"
            Image.new("RGB", (40, 40), "white").save(shirt_path)

            with self.assertRaises(AutomaticMaskError):
                create_automatic_color_mask(shirt_path)


if __name__ == "__main__":
    unittest.main()
