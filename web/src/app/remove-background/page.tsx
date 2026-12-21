"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import StudioTabs from "@/components/StudioTabs";

type Rgb = { red: number; green: number; blue: number };
type Dimensions = { width: number; height: number };

const maxUploadBytes = 16 * 1024 * 1024;
const maxImagePixels = 6_000_000;

async function removeConnectedBackground(
  imageData: ImageData,
  tolerance: number,
  cancelled: () => boolean,
): Promise<void> {
  const { data, width, height } = imageData;
  const pixelCount = width * height;
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 256));
  const colors = new Map<string, { color: Rgb; count: number }>();
  let edgeSamples = 0;
  let transparentSamples = 0;

  function sampleEdge(index: number) {
    const offset = index * 4;
    edgeSamples += 1;
    if (data[offset + 3] < 16) {
      transparentSamples += 1;
      return;
    }

    const red = Math.floor(data[offset] / 24) * 24;
    const green = Math.floor(data[offset + 1] / 24) * 24;
    const blue = Math.floor(data[offset + 2] / 24) * 24;
    const key = `${red}:${green}:${blue}`;
    const entry = colors.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      colors.set(key, {
        color: {
          red: Math.min(255, red + 12),
          green: Math.min(255, green + 12),
          blue: Math.min(255, blue + 12),
        },
        count: 1,
      });
    }
  }

  for (let x = 0; x < width; x += stride) {
    sampleEdge(x);
    sampleEdge((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += stride) {
    sampleEdge(y * width);
    sampleEdge(y * width + width - 1);
  }

  if (transparentSamples / edgeSamples > 0.9) return;

  const backgroundColors = [...colors.values()]
    .sort((first, second) => second.count - first.count)
    .slice(0, 6)
    .map((entry) => entry.color);
  if (!backgroundColors.length) {
    throw new Error("Could not detect a background color along the image edges.");
  }

  const visited = new Uint8Array(pixelCount);
  const queue = new Uint32Array(pixelCount);
  let queueLength = 0;

  function isBackground(index: number): boolean {
    const offset = index * 4;
    if (data[offset + 3] < 16) return true;

    return backgroundColors.some(
      ({ red, green, blue }) =>
        Math.max(
          Math.abs(data[offset] - red),
          Math.abs(data[offset + 1] - green),
          Math.abs(data[offset + 2] - blue),
        ) <= tolerance,
    );
  }

  function enqueue(index: number) {
    if (visited[index] || !isBackground(index)) return;
    visited[index] = 1;
    queue[queueLength] = index;
    queueLength += 1;
  }

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(y * width);
    enqueue(y * width + width - 1);
  }

  let head = 0;
  let nextYield = 50_000;
  while (head < queueLength) {
    const index = queue[head];
    data[index * 4 + 3] = 0;
    head += 1;

    if (index % width > 0) enqueue(index - 1);
    if (index % width < width - 1) enqueue(index + 1);
    if (index >= width) enqueue(index - width);
    if (index + width < pixelCount) enqueue(index + width);

    if (head >= nextYield) {
      if (cancelled()) throw new Error("Background removal was cancelled.");
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
      nextYield += 50_000;
    }
  }

  if (cancelled()) throw new Error("Background removal was cancelled.");
  let remainingPixels = 0;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] > 16) remainingPixels += 1;
  }
  if (remainingPixels === 0) {
    throw new Error(
      "The whole image matched the background. Try a lower sensitivity or an image with a clearer background.",
    );
  }
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create the transparent PNG."));
    }, "image/png");
  });
}

export default function RemoveBackgroundPage() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<Dimensions | null>(null);
  const [tolerance, setTolerance] = useState(36);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const processingRequest = useRef(0);

  useEffect(
    () => () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    },
    [sourceUrl],
  );

  useEffect(
    () => () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    },
    [resultUrl],
  );

  useEffect(() => {
    const requestId = ++processingRequest.current;
    let active = true;
    if (!imageFile) {
      return () => {
        active = false;
      };
    }

    const timeout = window.setTimeout(async () => {
      let sourceImageUrl: string | null = null;
      setProcessing(true);
      setError(null);
      setResultUrl(null);
      try {
        sourceImageUrl = URL.createObjectURL(imageFile);
        const sourceImage = document.createElement("img");
        sourceImage.src = sourceImageUrl;
        await sourceImage.decode();
        const imageWidth = sourceImage.naturalWidth;
        const imageHeight = sourceImage.naturalHeight;
        if (imageWidth * imageHeight > maxImagePixels) {
          throw new Error("Choose an image with 6 megapixels or fewer.");
        }

        const canvas = document.createElement("canvas");
        canvas.width = imageWidth;
        canvas.height = imageHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Your browser could not process this image.");

        context.drawImage(sourceImage, 0, 0);
        const imageData = context.getImageData(0, 0, imageWidth, imageHeight);
        await removeConnectedBackground(
          imageData,
          tolerance,
          () => !active || requestId !== processingRequest.current,
        );
        if (!active || requestId !== processingRequest.current) return;

        context.putImageData(imageData, 0, 0);
        const blob = await canvasToPng(canvas);
        const nextUrl = URL.createObjectURL(blob);
        if (!active || requestId !== processingRequest.current) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        setDimensions({ width: imageWidth, height: imageHeight });
        setResultUrl(nextUrl);
      } catch (requestError) {
        if (!active || requestId !== processingRequest.current) return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not remove the image background.",
        );
      } finally {
        if (sourceImageUrl) URL.revokeObjectURL(sourceImageUrl);
        if (active && requestId === processingRequest.current) {
          setProcessing(false);
        }
      }
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [imageFile, tolerance]);

  function chooseImage(file: File | null) {
    setError(null);
    setProcessing(false);
    setResultUrl(null);
    setDimensions(null);
    setImageFile(null);
    setSourceUrl(null);
    if (!file) return;
    if (file.size > maxUploadBytes) {
      setError("Choose an image smaller than 16 MB.");
      return;
    }

    setImageFile(file);
    setSourceUrl(URL.createObjectURL(file));
  }

  function clearImage() {
    setProcessing(false);
    setImageFile(null);
    setSourceUrl(null);
    setResultUrl(null);
    setDimensions(null);
    setError(null);
  }

  const downloadName = imageFile
    ? `${imageFile.name.replace(/\.[^.]+$/, "")}-transparent.png`
    : "design-transparent.png";

  return (
    <main className="studio-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Stitch Studio home">
          <span className="brand-mark">S</span>
          <span>
            STITCH<span className="brand-muted"> / STUDIO</span>
          </span>
        </Link>
        <StudioTabs active="remove-background" />
      </header>

      <section className="intro">
        <div>
          <p className="eyebrow">LOCAL IMAGE TOOL · 02</p>
          <h1>Keep the design.<br /><em>Lose the backdrop.</em></h1>
          <p className="intro-copy">
            Remove a plain background from your artwork and download a
            transparent PNG, ready to use in your mockup.
          </p>
        </div>
        <div className="intro-note">
          <span className="note-number">PRIVATE BY DESIGN</span>
          <p>Your image stays<br />in this browser</p>
        </div>
      </section>

      <section className="remove-workspace">
        <div className="setup-panel remove-controls">
          <div className="panel-heading">
            <div>
              <span className="step-label">BACKGROUND REMOVER</span>
              <h2>Make your design transparent</h2>
            </div>
            <span className="local-tag">LOCAL</span>
          </div>

          <label className="upload-field">
            <span className="field-title">Your design image</span>
            <span className="upload-box">
              <span className="upload-icon" aria-hidden="true">↑</span>
              <span>
                <strong>{imageFile?.name ?? "Choose an image"}</strong>
                <small>PNG, JPEG or WebP · max 16 MB</small>
              </span>
              <span className="browse-button">Browse</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  chooseImage(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </span>
          </label>

          <div className="removal-settings">
            <div className="removal-setting-heading">
              <label htmlFor="background-tolerance">Background sensitivity</label>
              <strong>{tolerance}</strong>
            </div>
            <input
              id="background-tolerance"
              type="range"
              min="12"
              max="90"
              value={tolerance}
              onChange={(event) => setTolerance(Number(event.target.value))}
              disabled={!imageFile || processing}
            />
            <div className="removal-range-labels">
              <span>Keep more detail</span>
              <span>Remove more background</span>
            </div>
          </div>

          <p className="removal-help">
            Best for plain, evenly lit backgrounds. If the edge needs cleanup,
            adjust sensitivity. Enclosed areas inside the design are kept.
          </p>
          {dimensions && (
            <p className="removal-dimensions">
              Image size: {dimensions.width} × {dimensions.height}px
            </p>
          )}
          {error && <p className="error-message" role="alert">{error}</p>}

          <div className="removal-actions">
            <a
              className={`generate-button ${!resultUrl || processing ? "is-disabled" : ""}`}
              href={resultUrl ?? undefined}
              download={downloadName}
              aria-disabled={!resultUrl || processing}
              tabIndex={!resultUrl || processing ? -1 : undefined}
            >
              {processing ? "Removing background…" : "Download transparent PNG"}
              <span aria-hidden="true">↓</span>
            </a>
            {imageFile && (
              <button className="clear-image-button" type="button" onClick={clearImage}>
                Clear
              </button>
            )}
          </div>
          <p className="privacy-note">
            Processing happens locally in your browser. The image is not uploaded.
          </p>
        </div>

        <section className="preview-panel remover-preview" aria-label="Background removal preview">
          <div className="preview-topline">
            <span className="step-label">PREVIEW</span>
            <span className="canvas-size">
              {processing ? "PROCESSING…" : resultUrl ? "TRANSPARENT PNG" : "UPLOAD AN IMAGE"}
            </span>
          </div>
          <div className="removal-preview-grid">
            <div className="removal-preview-card">
              <span className="preview-label">ORIGINAL</span>
              <div className="removal-image-frame">
                {sourceUrl ? (
                  <Image
                    src={sourceUrl}
                    alt="Original design"
                    width={dimensions?.width ?? 800}
                    height={dimensions?.height ?? 800}
                    unoptimized
                  />
                ) : (
                  <span className="removal-empty">Your image will appear here</span>
                )}
              </div>
            </div>
            <div className="removal-preview-card">
              <span className="preview-label">BACKGROUND REMOVED</span>
              <div className="removal-image-frame checkerboard">
                {resultUrl ? (
                  <Image
                    src={resultUrl}
                    alt="Design with transparent background"
                    width={dimensions?.width ?? 800}
                    height={dimensions?.height ?? 800}
                    unoptimized
                  />
                ) : (
                  <span className="removal-empty">
                    {processing ? "Removing background…" : "Transparent preview"}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="preview-footer">
            <div>
              <span className="preview-label">OUTPUT</span>
              <strong>
                {resultUrl
                  ? "Ready to place on your shirt"
                  : processing
                    ? "Removing edge-connected background"
                    : "Waiting for image"}
              </strong>
            </div>
            {resultUrl ? (
              <Link className="download-button" href="/">
                Open mockup studio <span aria-hidden="true">↗</span>
              </Link>
            ) : (
              <span className="preview-waiting">PNG with transparency</span>
            )}
          </div>
        </section>
      </section>

      <footer className="page-footer">
        <span>STITCH / STUDIO</span>
        <span>LOCAL BACKGROUND REMOVER</span>
      </footer>
    </main>
  );
}
