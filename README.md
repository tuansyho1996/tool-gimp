# T-shirt Mockup Engine

This project creates editable GIMP 3 garment templates, applies print artwork
inside a defined print area, and exports PNG mockups.

## Requirements

- Python 3.9 or newer
- Pillow (install with `python3 -m pip install Pillow` for the CLI tools)
- GIMP 3.x with the `python-fu-eval` batch interpreter
- GIMP available as `gimp` on `PATH`, or Flatpak `org.gimp.GIMP`

## Generate the starter mockup

From the project directory:

```bash
python3 scripts/generate_mockup.py
```

The first run initializes the structure and creates:

```text
templates/white-shirt.xcf
templates/black-shirt.xcf
templates/hoodie.xcf
artworks/design-001.png
artworks/design-002.png
masks/print-area.png
output/mockup-001.png
```

The template XCF files keep the studio background and garment on separate
layers. The print mask is a white-on-black PNG matching the placement used by
the renderer. Add a transparent PNG or JPEG to `artworks/` and run the batch
export command to create one preview for each design.

## Render a specific design

```bash
python3 scripts/generate_mockup.py \
  --template black-shirt \
  --artwork artworks/design-001.png \
  --output output/black-shirt-design-001.png
```

Artwork is scaled proportionally to fit the print area and clipped to its
rounded-rectangle boundary. Use transparent artwork for clean print placement.

## Change template color

Create a new editable XCF template in a custom color:

```bash
python3 scripts/change_color.py --template white-shirt --color "#d5d0c4"
```

By default, this writes `templates/white-shirt-d5d0c4.xcf`. Use
`--output templates/my-shirt.xcf` to choose another path.

## Batch export

Place designs in `artworks/`, then run:

```bash
python3 scripts/batch_export.py --template templates/white-shirt.xcf
```

This writes numbered previews such as `output/mockup-001.png` and
`output/mockup-002.png` for every PNG and JPEG in the artwork directory.
Change the input or output directories with
`--artworks-dir` and `--output-dir`.

To restore the starter assets and templates from their built-in designs:

```bash
python3 scripts/generate_mockup.py --force-setup
```

## Run the local web app

The local MVP has a Next.js upload/preview page and a Python API worker that
renders each job through GIMP. Start the worker and web app in separate
terminals from the project directory.

Terminal 1 — install and start the worker:

On Debian/Ubuntu, install Python's virtual-environment support first if
`python3 -m venv` reports that `ensurepip` is unavailable:

```bash
sudo apt install python3-venv
```

If your system specifies a versioned package, install the package named in the
error message (for example, `python3.14-venv`). Then run:

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r worker/requirements.txt
.venv/bin/uvicorn worker.app:app --host 127.0.0.1 --port 8000
```

Terminal 2 — install and start Next.js:

```bash
cd web
npm install
npm run dev
```

Open the local URL printed by Next.js (usually
[http://localhost:3000](http://localhost:3000); it selects another port if that
one is occupied). Choose a built-in garment, pick its color, and upload a
design to automatically update the preview. Select **Save mockup** to save a
numbered PNG in `output/` and download it from the page. Built-in garments and
custom shirt photos can be recolored from the color picker.
For custom photos, the worker automatically detects the shirt from transparency
or the image background and preserves its shading. Detection works best with a
transparent PNG or a clear, contrasting background; photos where the shirt and
background blend together cannot be recolored automatically. Transparent PNG
artwork is recommended; the worker detects and converts other readable image
formats to PNG. Uploaded files are held in a temporary directory and removed
after rendering.

Use the **Remove background** tab to make a design image transparent in your
browser and download it as a PNG. The tool works best with a plain background;
adjust sensitivity to remove more or less of the edge-connected background.
Images are processed locally and limited to 6 megapixels.

### Use your own shirt photo

Choose **Your own photo**. To create a reusable template:

- Give the template a name and upload a front-facing shirt photo.
- Drag over the photo to mark the printable area. The app creates a matching
  rounded-rectangle mask; no separate mask image is needed.
- Shirt-area detection for recoloring is automatic and separate from the
  printable-area rectangle. Use a transparent image or a background that
  contrasts with the shirt for the most reliable color changes.
- Select **Create & save template**. The shirt image, generated mask, print
  placement, automatically detected color mask (when possible), and template
  details are saved under `templates/custom/`.
- Select the saved template whenever you generate another mockup.

Artwork is fitted to the drawn area and clipped to its mask. The current
custom-template workflow can warp and shade the design to follow folds detected
from the shirt photo; adjust **Fold intensity** or turn **Follow shirt folds**
off if needed. This is a 2D fabric-lighting approximation, not a full 3D
perspective simulation. Run both services on your computer and keep the worker
bound to `127.0.0.1`.
