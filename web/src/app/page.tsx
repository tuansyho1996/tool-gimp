"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, PointerEvent as ReactPointerEvent } from "react";
import StudioTabs from "@/components/StudioTabs";

type Garment = "white-shirt" | "black-shirt" | "hoodie" | "custom";
type BuiltInGarment = Exclude<Garment, "custom">;
type Placement = {
  left: string;
  top: string;
  width: string;
  height: string;
};

type SavedTemplate = {
  id: string;
  name: string;
  width: number;
  height: number;
  can_recolor?: boolean;
  color_mask_error?: string;
  placement: { left: number; top: number; width: number; height: number };
};

type MaskRect = { left: number; top: number; width: number; height: number };
type Point = { x: number; y: number };

const garmentOptions: { value: Garment; title: string; detail: string }[] = [
  { value: "white-shirt", title: "Natural tee", detail: "White cotton" },
  { value: "black-shirt", title: "Black tee", detail: "Classic fit" },
  { value: "hoodie", title: "Everyday hoodie", detail: "Pullover" },
  { value: "custom", title: "Your own photo", detail: "Automatic color detection" },
];

const defaultGarmentColors: Record<BuiltInGarment, string> = {
  "white-shirt": "#f1eee5",
  "black-shirt": "#282a2b",
  hoodie: "#b9b3a8",
};

function makeMockupFormData(
  artwork: File,
  garment: Garment,
  selectedCustomId: string | null,
  savedTemplates: SavedTemplate[],
  placement: Placement,
  garmentColor: string | null,
  fabricFit: boolean,
  fabricStrength: number,
  saveToOutput: boolean,
): FormData | null {
  const customTemplate = savedTemplates.find(
    (savedTemplate) => savedTemplate.id === selectedCustomId,
  );
  if (garment === "custom" && !customTemplate) return null;

  const formData = new FormData();
  formData.set("artwork", artwork);
  formData.set(
    "template",
    garment === "custom" ? `custom:${selectedCustomId}` : garment,
  );
  if (garmentColor) formData.set("color", garmentColor);
  if (garment === "custom") {
    formData.set("fabric_fit", String(fabricFit));
    formData.set("fabric_strength", String(fabricStrength));
  }
  formData.set("save_to_output", String(saveToOutput));

  const selectedPlacement =
    garment === "custom" && customTemplate
      ? Object.fromEntries(
          Object.entries(customTemplate.placement).map(([key, value]) => [
            key,
            String(value),
          ]),
        )
      : placement;
  for (const [key, value] of Object.entries(selectedPlacement)) {
    formData.set(key, value);
  }
  return formData;
}

export default function Home() {
  const [garment, setGarment] = useState<Garment>("white-shirt");
  const [garmentColors, setGarmentColors] =
    useState<Record<BuiltInGarment, string>>(defaultGarmentColors);
  const [customGarmentColor, setCustomGarmentColor] = useState("#f1eee5");
  const [fabricFit, setFabricFit] = useState(true);
  const [fabricStrength, setFabricStrength] = useState(0.75);
  const [artwork, setArtwork] = useState<File | null>(null);
  const [shirtPhoto, setShirtPhoto] = useState<File | null>(null);
  const [shirtPhotoUrl, setShirtPhotoUrl] = useState<string | null>(null);
  const [shirtDimensions, setShirtDimensions] = useState<{ width: number; height: number } | null>(null);
  const [templateName, setTemplateName] = useState("My garment");
  const [maskRect, setMaskRect] = useState<MaskRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });
  const [savedTemplates, setSavedTemplates] = useState<SavedTemplate[]>([]);
  const [selectedCustomId, setSelectedCustomId] = useState<string | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [placement, setPlacement] = useState<Placement>({
    left: "43.75",
    top: "36.67",
    width: "15",
    height: "20.83",
  });
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [savedMockupPath, setSavedMockupPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workerReady, setWorkerReady] = useState<boolean | null>(null);
  const drawStart = useRef<Point | null>(null);
  const previewRequestId = useRef(0);
  const selectedCustomTemplate = savedTemplates.find(
    (savedTemplate) => savedTemplate.id === selectedCustomId,
  );
  const selectedGarmentColor =
    garment === "custom"
      ? selectedCustomTemplate?.can_recolor === false
        ? null
        : selectedCustomTemplate
          ? customGarmentColor
          : null
      : garmentColors[garment];

  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then((response) => response.ok)
      .then((ready) => {
        if (active) setWorkerReady(ready);
      })
      .catch(() => {
        if (active) setWorkerReady(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/templates")
      .then(async (response) => {
        const body = (await response.json()) as {
          templates?: SavedTemplate[];
          error?: string;
        };
        if (!response.ok) throw new Error(body.error ?? "Could not load saved templates.");
        return body.templates ?? [];
      })
      .then((templates) => {
        if (active) setSavedTemplates(templates);
      })
      .catch(() => {
        if (active) setError("Could not load saved templates. Check that the GIMP worker is running.");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  useEffect(
    () => () => {
      if (shirtPhotoUrl) URL.revokeObjectURL(shirtPhotoUrl);
    },
    [shirtPhotoUrl],
  );

  useEffect(() => {
    const requestId = ++previewRequestId.current;
    const controller = new AbortController();
    let active = true;
    const formData =
      artwork &&
      makeMockupFormData(
        artwork,
        garment,
        selectedCustomId,
        savedTemplates,
        placement,
        selectedGarmentColor,
        fabricFit,
        fabricStrength,
        false,
      );

    if (!formData) {
      return () => {
        active = false;
        controller.abort();
      };
    }

    const timeout = window.setTimeout(async () => {
      setPreviewBusy(true);
      setError(null);
      try {
        const response = await fetch("/api/mockup", {
          method: "POST",
          body: formData,
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = (await response.json()) as { error?: string };
          throw new Error(body.error ?? "Could not update the mockup preview.");
        }
        const blob = await response.blob();
        if (!blob.size || (blob.type && !blob.type.startsWith("image/"))) {
          throw new Error("The worker returned an invalid mockup preview.");
        }
        const result = URL.createObjectURL(blob);
        if (!active || requestId !== previewRequestId.current) {
          URL.revokeObjectURL(result);
          return;
        }
        setPreviewUrl(result);
      } catch (requestError) {
        if (!active || controller.signal.aborted) return;
        setError(
          requestError instanceof Error
            ? requestError.message
            : "Could not update the mockup preview.",
        );
      } finally {
        if (active && requestId === previewRequestId.current) {
          setPreviewBusy(false);
        }
      }
    }, 350);

    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [
    artwork,
    garment,
    selectedCustomId,
    savedTemplates,
    placement,
    selectedGarmentColor,
    fabricFit,
    fabricStrength,
  ]);

  function updatePlacement(field: keyof Placement, value: string) {
    setSavedMockupPath(null);
    setPreviewBusy(false);
    setPlacement((current) => ({ ...current, [field]: value }));
  }

  function chooseShirtPhoto(file: File | null) {
    setError(null);
    setShirtPhoto(file);
    setShirtDimensions(null);
    setMaskRect({ left: 0, top: 0, width: 0, height: 0 });
    setShirtPhotoUrl(file ? URL.createObjectURL(file) : null);
    if (!file) return;
    createImageBitmap(file)
      .then((image) => {
        setShirtDimensions({ width: image.width, height: image.height });
        image.close();
      })
      .catch(() => {
        setError("This image can’t be previewed in the browser. Try PNG, JPEG, or WebP.");
      });
  }

  function pointerPoint(event: ReactPointerEvent<HTMLDivElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100)),
      y: Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100)),
    };
  }

  function rectFromPoints(start: Point, end: Point): MaskRect {
    return {
      left: Math.min(start.x, end.x),
      top: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    };
  }

  function startMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (!shirtDimensions) return;
    event.preventDefault();
    const point = pointerPoint(event);
    drawStart.current = point;
    setMaskRect({ left: point.x, top: point.y, width: 0, height: 0 });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (drawStart.current) setMaskRect(rectFromPoints(drawStart.current, pointerPoint(event)));
  }

  function finishMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drawStart.current) return;
    const rect = rectFromPoints(drawStart.current, pointerPoint(event));
    drawStart.current = null;
    setMaskRect(rect);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (rect.width < 1 || rect.height < 1) {
      setError("Drag on the shirt photo to draw a larger printable area.");
    } else {
      setError(null);
    }
  }

  async function saveTemplate() {
    setError(null);
    if (!shirtPhoto || !shirtDimensions) {
      setError("Choose a shirt photo before saving a template.");
      return;
    }
    if (maskRect.width < 1 || maskRect.height < 1) {
      setError("Drag on the photo to draw the printable area.");
      return;
    }

    const formData = new FormData();
    formData.set("name", templateName);
    formData.set("shirt_image", shirtPhoto);
    for (const [field, value] of Object.entries(maskRect)) {
      formData.set(field, String(value));
    }

    setSavingTemplate(true);
    try {
      const response = await fetch("/api/templates", {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as SavedTemplate | { error?: string };
      if (!response.ok || !("id" in body)) {
        throw new Error("error" in body ? body.error ?? "Could not save template." : "Could not save template.");
      }
      setSavedTemplates((current) => [
        body,
        ...current.filter((template) => template.id !== body.id),
      ]);
      setSelectedCustomId(body.id);
      setSavedMockupPath(null);
      setPreviewBusy(false);
      setPlacement({
        left: String(body.placement.left),
        top: String(body.placement.top),
        width: String(body.placement.width),
        height: String(body.placement.height),
      });
      setError(null);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not save the custom template.",
      );
    } finally {
      setSavingTemplate(false);
    }
  }

  async function saveMockup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!artwork) {
      setError("Choose a PNG or JPEG design first.");
      return;
    }
    if (
      garment === "custom" &&
      (!selectedCustomId ||
        !savedTemplates.some((savedTemplate) => savedTemplate.id === selectedCustomId))
    ) {
      setError("Save a custom shirt template and draw its print area first.");
      return;
    }

    const formData = makeMockupFormData(
      artwork,
      garment,
      selectedCustomId,
      savedTemplates,
      placement,
      selectedGarmentColor,
      fabricFit,
      fabricStrength,
      true,
    );
    if (!formData) {
      setError("Select a saved custom template before saving the mockup.");
      return;
    }

    setBusy(true);
    try {
      const response = await fetch("/api/mockup", {
        method: "POST",
        body: formData,
      });
      if (!response.ok) {
        const body = (await response.json()) as { error?: string };
        throw new Error(body.error ?? "Could not create the mockup.");
      }
      const savedPath = response.headers.get("X-Mockup-File");
      if (!savedPath) {
        throw new Error("The worker did not confirm that the mockup was saved. Restart it and try again.");
      }
      setPreviewUrl(URL.createObjectURL(await response.blob()));
      setSavedMockupPath(savedPath);
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not create the mockup.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="studio-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Stitch Studio home">
          <span className="brand-mark">S</span>
          <span>
            STITCH<span className="brand-muted"> / STUDIO</span>
          </span>
        </Link>
        <StudioTabs active="mockup" />
        <div className={`worker-status ${workerReady ? "is-ready" : ""}`}>
          <span className="status-dot" />
          {workerReady === null
            ? "Checking GIMP worker"
            : workerReady
              ? "GIMP worker ready"
              : "GIMP worker offline"}
        </div>
      </header>

      <section className="intro">
        <div>
          <p className="eyebrow">LOCAL MOCKUP WORKSPACE · 01</p>
          <h1>Make your next<br />garment idea <em>real.</em></h1>
          <p className="intro-copy">
            Add your artwork, choose a garment, and let GIMP build a clean
            product preview on your machine.
          </p>
        </div>
        <div className="intro-note">
          <span className="note-number">01 — 03</span>
          <p>Choose garment<br />Add artwork<br />Generate preview</p>
        </div>
      </section>

      <section className="workspace">
        <form className="setup-panel" onSubmit={saveMockup}>
          <div className="panel-heading">
            <div>
              <span className="step-label">STEP 01</span>
              <h2>Set up your mockup</h2>
            </div>
            <span className="local-tag">SAVED LOCALLY</span>
          </div>

          <fieldset className="garment-fieldset">
            <legend>Choose a garment</legend>
            <div className="garment-grid">
              {garmentOptions.map((option, index) => (
                <label
                  className={`garment-option ${garment === option.value ? "selected" : ""}`}
                  key={option.value}
                >
                  <input
                    type="radio"
                    name="garment"
                    value={option.value}
                    checked={garment === option.value}
                    onChange={() => {
                      setSavedMockupPath(null);
                      setPreviewBusy(false);
                      setGarment(option.value);
                    }}
                  />
                  <span className={`garment-swatch swatch-${index}`} aria-hidden="true">
                    <span />
                  </span>
                  <span className="garment-copy">
                    <strong>{option.title}</strong>
                    <small>{option.detail}</small>
                  </span>
                  <span className="radio-mark" />
                </label>
              ))}
            </div>
          </fieldset>

          {(garment !== "custom" ||
            (selectedCustomTemplate && selectedCustomTemplate.can_recolor !== false)) && (
            <label className="garment-color-control">
              <span className="garment-color-label">Garment color</span>
              <span className="garment-color-picker">
                <input
                  type="color"
                  aria-label="Garment color"
                  value={
                    selectedGarmentColor ??
                    (garment === "custom"
                      ? customGarmentColor
                      : defaultGarmentColors["white-shirt"])
                  }
                  onChange={(event) => {
                    setSavedMockupPath(null);
                    setPreviewBusy(false);
                    setError(null);
                    if (garment === "custom") {
                      setCustomGarmentColor(event.target.value);
                    } else {
                      setGarmentColors((current) => ({
                        ...current,
                        [garment]: event.target.value,
                      }));
                    }
                  }}
                />
                <strong>{selectedGarmentColor?.toUpperCase()}</strong>
                <small>
                  {garment === "custom"
                    ? "Automatically detected shirt area"
                    : "Updates the live preview"}
                </small>
              </span>
            </label>
          )}

          <div className="form-divider" />

          <label className="upload-field">
            <span className="field-title">
              <span className="step-label">STEP 02</span>
              Your design
            </span>
            <span className="upload-box">
              <span className="upload-icon" aria-hidden="true">↑</span>
              <span>
                <strong>{artwork?.name ?? "Choose artwork file"}</strong>
                <small>PNG, JPEG, WebP or another readable image · max 16 MB</small>
              </span>
              <span className="browse-button">Browse</span>
              <input
                type="file"
                accept="image/*"
                required
                onChange={(event) => {
                  setSavedMockupPath(null);
                  setPreviewBusy(false);
                  setArtwork(event.target.files?.[0] ?? null);
                }}
              />
            </span>
          </label>

          {garment === "custom" && (
            <div className="custom-fields">
              <label className="upload-field">
                <span className="field-title">Saved custom templates</span>
                <select
                  className="template-select"
                  value={selectedCustomId ?? ""}
                  onChange={(event) => {
                    setSavedMockupPath(null);
                    setPreviewBusy(false);
                    setSelectedCustomId(event.target.value || null);
                    setError(null);
                  }}
                >
                  <option value="">Choose a saved template</option>
                  {savedTemplates.map((template) => (
                    <option value={template.id} key={template.id}>
                      {template.name} · {template.width} × {template.height}
                    </option>
                  ))}
                </select>
                <small className="saved-template-note">
                  {savedTemplates.length
                    ? `${savedTemplates.length} reusable template${savedTemplates.length === 1 ? "" : "s"}`
                    : "Create your first template below"}
                </small>
                {selectedCustomTemplate?.can_recolor === false && (
                  <small className="saved-template-note">
                    {selectedCustomTemplate.color_mask_error ??
                      "Automatic color detection is unavailable for this photo."}
                  </small>
                )}
              </label>

              <div className="template-builder">
                <div className="template-builder-heading">
                  <span className="step-label">NEW TEMPLATE</span>
                  <strong>Draw the printable area</strong>
                </div>
                <label className="template-name-field">
                  <span>Template name</span>
                  <input
                    type="text"
                    maxLength={60}
                    value={templateName}
                    onChange={(event) => setTemplateName(event.target.value)}
                    placeholder="e.g. Navy front tee"
                  />
                </label>

                <label className="upload-field">
                  <span className="field-title">Shirt photo</span>
                  <span className="upload-box compact-upload">
                    <span className="upload-icon" aria-hidden="true">＋</span>
                    <span>
                      <strong>{shirtPhoto?.name ?? "Choose shirt photo"}</strong>
                      <small>Front-facing image · max 16 MB</small>
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(event) => chooseShirtPhoto(event.target.files?.[0] ?? null)}
                    />
                  </span>
                </label>

                <div
                  className={`mask-editor ${shirtPhotoUrl ? "has-photo" : ""}`}
                  style={
                    shirtDimensions
                      ? { aspectRatio: `${shirtDimensions.width} / ${shirtDimensions.height}` }
                      : undefined
                  }
                  onPointerDown={startMaskDraw}
                  onPointerMove={moveMaskDraw}
                  onPointerUp={finishMaskDraw}
                  onPointerCancel={finishMaskDraw}
                  aria-label="Drag to mark the printable area on the shirt photo"
                  role="img"
                >
                  {shirtPhotoUrl ? (
                    <>
                      <Image
                        src={shirtPhotoUrl}
                        alt="Uploaded shirt template"
                        fill
                        unoptimized
                        sizes="(max-width: 900px) 90vw, 420px"
                        className="mask-photo-image"
                      />
                      <div className="mask-editor-tint" />
                      {maskRect.width > 0 && maskRect.height > 0 && (
                        <div
                          className="mask-print-region"
                          style={{
                            left: `${maskRect.left}%`,
                            top: `${maskRect.top}%`,
                            width: `${maskRect.width}%`,
                            height: `${maskRect.height}%`,
                          }}
                        />
                      )}
                      <span className="mask-editor-instruction">DRAG TO DRAW PRINT AREA</span>
                    </>
                  ) : (
                    <div className="mask-editor-empty">
                      <span aria-hidden="true">⌖</span>
                      <strong>Upload a shirt photo to begin</strong>
                      <small>Then drag across the image to mark where the artwork can print.</small>
                    </div>
                  )}
                </div>
                {shirtDimensions && (
                  <div className="mask-readout">
                    <span>{shirtDimensions.width} × {shirtDimensions.height}px</span>
                    {maskRect.width > 0 && maskRect.height > 0 ? (
                      <span>
                        Area {maskRect.left.toFixed(1)}%, {maskRect.top.toFixed(1)}% ·{" "}
                        {maskRect.width.toFixed(1)}% × {maskRect.height.toFixed(1)}%
                      </span>
                    ) : (
                      <span>Printable area not drawn</span>
                    )}
                  </div>
                )}
                <p className="mask-help">
                  Drag a rectangle around the print zone. The app automatically
                  detects the shirt for recoloring when the photo has a clear,
                  contrasting background.
                </p>
                <button
                  className="save-template-button"
                  type="button"
                  onClick={saveTemplate}
                  disabled={
                    savingTemplate ||
                    !shirtPhoto ||
                    !shirtDimensions ||
                    maskRect.width < 1 ||
                    maskRect.height < 1
                  }
                >
                  {savingTemplate ? "Creating mask…" : "Create & save template"}
                  {!savingTemplate && <span aria-hidden="true">＋</span>}
                </button>
              </div>
            </div>
          )}

          {garment === "custom" && selectedCustomTemplate && (
            <div className="fabric-fit-settings">
              <label className="fabric-fit-toggle">
                <input
                  type="checkbox"
                  checked={fabricFit}
                  onChange={(event) => {
                    setSavedMockupPath(null);
                    setFabricFit(event.target.checked);
                  }}
                />
                <span>
                  <strong>Follow shirt folds</strong>
                  <small>Approximate fabric warping and shading from the shirt photo.</small>
                </span>
              </label>
              {fabricFit && (
                <label className="fabric-fit-strength">
                  <span>
                    Fold intensity
                    <strong>{Math.round(fabricStrength * 100)}%</strong>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="1.5"
                    step="0.05"
                    value={fabricStrength}
                    onChange={(event) => {
                      setSavedMockupPath(null);
                      setFabricStrength(Number(event.target.value));
                    }}
                  />
                </label>
              )}
            </div>
          )}

          <div className="form-divider" />

          {garment !== "custom" && (
            <details className="placement-settings">
              <summary>
                <span className="step-label">STEP 03</span>
                Print placement
                <span className="summary-hint">Percent of image</span>
              </summary>
              <div className="placement-grid">
                {(
                  [
                    ["left", "Left"],
                    ["top", "Top"],
                    ["width", "Width"],
                    ["height", "Height"],
                  ] as const
                ).map(([key, title]) => (
                  <label key={key}>
                    <span>{title}</span>
                    <span className="percent-input">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        value={placement[key]}
                        onChange={(event) => updatePlacement(key, event.target.value)}
                      />
                      <span>%</span>
                    </span>
                  </label>
                ))}
              </div>
            </details>
          )}

          {error && <p className="error-message" role="alert">{error}</p>}

          <button className="generate-button" type="submit" disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" />
                Saving mockup…
              </>
            ) : (
              <>
                Save mockup
                <span aria-hidden="true">↗</span>
              </>
            )}
          </button>
          <p className="privacy-note">
            Your files stay on this computer. Nothing is uploaded to a cloud
            service.
          </p>
        </form>

        <section className="preview-panel" aria-label="Mockup preview">
          <div className="preview-topline">
            <span className="step-label">LIVE CANVAS</span>
            <span className="canvas-size">1600 × 1200</span>
          </div>
          <div className={`preview-canvas ${previewUrl ? "has-preview" : ""}`}>
            {previewUrl ? (
              <Image
                src={previewUrl}
                alt="Generated garment mockup preview"
                width={1600}
                height={1200}
                unoptimized
                priority
              />
            ) : (
              <div className="empty-preview">
                <div className="preview-garment" aria-hidden="true">
                  <svg viewBox="0 0 260 290" fill="none">
                    <path
                      d="M92 44 117 28h26l25 16 42 21-16 48-24-9 4 136H86l4-136-24 9-16-48 42-21Z"
                      fill="currentColor"
                    />
                    <path d="M112 30c2 19 34 19 36 0" stroke="#f4f0e7" strokeWidth="7" />
                    <path d="M104 117h52" stroke="#d7d1c5" strokeWidth="2" />
                  </svg>
                  {artwork && <span className="design-chip">DESIGN READY</span>}
                </div>
                <strong>Your preview will appear here</strong>
                <p>Choose a garment and add artwork to get started.</p>
              </div>
            )}
          </div>
          <div className="preview-footer">
            <div>
              <span className="preview-label">OUTPUT</span>
              <strong>
                {savedMockupPath
                  ? `Saved: ${savedMockupPath}`
                  : previewBusy
                    ? "Updating preview…"
                    : previewUrl
                      ? "Preview ready"
                      : "Waiting for design"}
              </strong>
            </div>
            {previewUrl && savedMockupPath ? (
              <a
                className="download-button"
                href={previewUrl}
                download={savedMockupPath.slice(savedMockupPath.lastIndexOf("/") + 1)}
              >
                Download saved PNG <span aria-hidden="true">↓</span>
              </a>
            ) : (
              <span className="preview-waiting">
                {previewUrl ? "Preview updates automatically" : "Choose a design"}
              </span>
            )}
          </div>
        </section>
      </section>

      <footer className="page-footer">
        <span>STITCH / STUDIO</span>
        <span>LOCAL MOCKUP ENGINE · POWERED BY GIMP 3</span>
      </footer>
    </main>
  );
}
