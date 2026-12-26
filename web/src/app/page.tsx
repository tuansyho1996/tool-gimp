"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent } from "react";
import StudioTabs from "@/components/StudioTabs";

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
type MaskDrag = {
  point: Point;
  rect: MaskRect;
  mode: "draw" | "move";
};
type PrintPosition = "all" | "left" | "center" | "right";
type PrintSize = "pocket" | "standard" | "oversized";
type BatchResult = {
  templateId: string;
  templateName: string;
  garmentColor: string | null;
  savedPath?: string;
  error?: string;
};
type BatchProgress = {
  current: number;
  total: number;
  templateName: string;
  garmentColor: string | null;
};
type GarmentColorOption = { name: string; value: string };

const garmentColorOptions: GarmentColorOption[] = [
  { name: "Cream", value: "#f1eee5" },
  { name: "White", value: "#f8f8f5" },
  { name: "Black", value: "#252525" },
  { name: "Heather gray", value: "#929493" },
  { name: "Navy", value: "#23324a" },
  { name: "Royal blue", value: "#3569ad" },
  { name: "Red", value: "#c83d42" },
  { name: "Forest green", value: "#3c634d" },
  { name: "Yellow", value: "#e5c94b" },
  { name: "Beige", value: "#c9b99b" },
];

function garmentColorName(color: string): string {
  return garmentColorOptions.find((option) => option.value === color)?.name ?? color.toUpperCase();
}

const printPositions: { value: PrintPosition; label: string }[] = [
  { value: "all", label: "All-over front" },
  { value: "left", label: "Left chest" },
  { value: "center", label: "Center chest" },
  { value: "right", label: "Right chest" },
];

const printSizes: {
  value: PrintSize;
  label: string;
  detail: string;
  width: number;
  height: number;
}[] = [
  { value: "pocket", label: "Pocket graphic", detail: "3.5 in wide", width: 7, height: 9 },
  { value: "standard", label: "Standard front", detail: "10 in wide", width: 20, height: 26 },
  { value: "oversized", label: "Oversized front", detail: "12 in wide", width: 24, height: 32 },
];

function getPresetMaskRect(position: PrintPosition, size: PrintSize): MaskRect {
  const dimensions = printSizes.find((option) => option.value === size) ?? printSizes[1];
  const centerX = position === "left" ? 55 : position === "right" ? 45 : 50;
  const top = position === "all" ? 27 : position === "center" ? 31 : 33;
  return {
    left: centerX - dimensions.width / 2,
    top,
    width: dimensions.width,
    height: dimensions.height,
  };
}

function makeMockupFormData(
  artwork: File,
  selectedCustomId: string | null,
  savedTemplates: SavedTemplate[],
  garmentColor: string | null,
  fabricFit: boolean,
  fabricStrength: number,
  saveToOutput: boolean,
): FormData | null {
  const customTemplate = savedTemplates.find(
    (savedTemplate) => savedTemplate.id === selectedCustomId,
  );
  if (!customTemplate) return null;

  const formData = new FormData();
  formData.set("artwork", artwork);
  formData.set("template", `custom:${customTemplate.id}`);
  if (garmentColor) formData.set("color", garmentColor);
  formData.set("fabric_fit", String(fabricFit));
  formData.set("fabric_strength", String(fabricStrength));
  formData.set("save_to_output", String(saveToOutput));
  for (const [key, value] of Object.entries(customTemplate.placement)) {
    formData.set(key, String(value));
  }
  return formData;
}

export default function Home() {
  const [customGarmentColor, setCustomGarmentColor] = useState("#f1eee5");
  const [selectedGarmentColors, setSelectedGarmentColors] = useState(["#f1eee5"]);
  const [newGarmentColor, setNewGarmentColor] = useState("#7d8f78");
  const [customGarmentColors, setCustomGarmentColors] = useState<string[]>([]);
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
  const [selectedCustomIds, setSelectedCustomIds] = useState<string[]>([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [printPosition, setPrintPosition] = useState<PrintPosition>("center");
  const [printSize, setPrintSize] = useState<PrintSize>("standard");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [savedMockupPath, setSavedMockupPath] = useState<string | null>(null);
  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [workerReady, setWorkerReady] = useState<boolean | null>(null);
  const drawStart = useRef<MaskDrag | null>(null);
  const previewRequestId = useRef(0);
  const selectedCustomTemplate = savedTemplates.find(
    (savedTemplate) => savedTemplate.id === selectedCustomId,
  );
  const selectedGarmentColor =
    selectedCustomTemplate?.can_recolor === false
      ? null
      : selectedCustomTemplate
        ? customGarmentColor
        : null;
  const hasPrintArea = maskRect.width > 0 && maskRect.height > 0;
  const areaWidthPixels = shirtDimensions
    ? (shirtDimensions.width * maskRect.width) / 100
    : 0;
  const areaHeightPixels = shirtDimensions
    ? (shirtDimensions.height * maskRect.height) / 100
    : 0;
  const areaAspectRatio = areaHeightPixels > 0 ? areaWidthPixels / areaHeightPixels : 0;
  const areaIsSquare =
    hasPrintArea &&
    Math.abs(areaWidthPixels - areaHeightPixels) <=
      Math.max(areaWidthPixels, areaHeightPixels) * 0.01;
  const batchSuccessCount = batchResults.filter((result) => Boolean(result.savedPath)).length;
  const hasRecolorableSelection = savedTemplates.some(
    (template) =>
      selectedCustomIds.includes(template.id) && template.can_recolor !== false,
  );
  const selectedGenerationCount = selectedCustomIds.reduce((count, templateId) => {
    const template = savedTemplates.find((savedTemplate) => savedTemplate.id === templateId);
    return count + (template ? (template.can_recolor === false ? 1 : selectedGarmentColors.length) : 0);
  }, 0);
  const normalizedCustomGarmentColor = customGarmentColor.toLowerCase();
  const canAddGarmentColor = ![
    ...garmentColorOptions.map((option) => option.value),
    ...customGarmentColors,
  ].some((color) => color.toLowerCase() === newGarmentColor.toLowerCase());

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try {
        const storedColors = window.localStorage.getItem("stitch-studio-garment-colors");
        if (storedColors) {
          const parsedColors: unknown = JSON.parse(storedColors);
          if (
            !Array.isArray(parsedColors) ||
            parsedColors.some(
              (color) => typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color),
            )
          ) {
            throw new Error("Saved garment colors have an invalid format.");
          }
          setCustomGarmentColors([
            ...new Set(parsedColors.map((color: string) => color.toLowerCase())),
          ]);
        }
      } catch (storageError) {
        setError(
          storageError instanceof Error
            ? `Could not load saved garment colors: ${storageError.message}`
            : "Could not load saved garment colors.",
        );
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, []);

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
    if (busy || batchResults.length > 0) {
      return () => {
        active = false;
        controller.abort();
      };
    }
    const formData =
      artwork &&
      makeMockupFormData(
        artwork,
        selectedCustomId,
        savedTemplates,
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
    selectedCustomId,
    savedTemplates,
    selectedGarmentColor,
    fabricFit,
    fabricStrength,
    busy,
    batchResults.length,
  ]);

  function toggleTemplateSelection(templateId: string, checked: boolean) {
    const nextSelection = checked
      ? [...new Set([...selectedCustomIds, templateId])]
      : selectedCustomIds.filter((id) => id !== templateId);
    setSelectedCustomIds(nextSelection);
    if (checked) {
      setSelectedCustomId(templateId);
    } else if (selectedCustomId === templateId) {
      const nextActiveTemplate = nextSelection[0] ?? null;
      setSelectedCustomId(nextActiveTemplate);
      if (!nextActiveTemplate) setPreviewUrl(null);
    }

    setSavedMockupPath(null);
    setBatchResults([]);
    setError(null);
  }

  function chooseGarmentColor(color: string) {
    setCustomGarmentColor(color);
    setSavedMockupPath(null);
    setError(null);
    setBatchResults([]);
  }

  function toggleGarmentColor(color: string) {
    const normalizedColor = color.toLowerCase();
    const isSelected = selectedGarmentColors.includes(normalizedColor);
    if (isSelected && selectedGarmentColors.length === 1) return;

    const nextColors = isSelected
      ? selectedGarmentColors.filter((selectedColor) => selectedColor !== normalizedColor)
      : [...selectedGarmentColors, normalizedColor];
    setSelectedGarmentColors(nextColors);
    chooseGarmentColor(
      isSelected && normalizedCustomGarmentColor === normalizedColor
        ? nextColors[0]
        : normalizedColor,
    );
  }

  function addGarmentColor() {
    if (!canAddGarmentColor) return;
    const color = newGarmentColor.toLowerCase();
    const nextColors = [...customGarmentColors, color];
    try {
      window.localStorage.setItem(
        "stitch-studio-garment-colors",
        JSON.stringify(nextColors),
      );
    } catch (storageError) {
      setError(
        storageError instanceof Error
          ? `Could not save custom garment color: ${storageError.message}`
          : "Could not save custom garment color.",
      );
      return;
    }
    setCustomGarmentColors(nextColors);
    setSelectedGarmentColors((selectedColors) => [...selectedColors, color]);
    chooseGarmentColor(color);
  }

  function selectAllTemplates() {
    const templateIds = savedTemplates.map((template) => template.id);
    setSelectedCustomIds(templateIds);
    setSelectedCustomId(templateIds[0] ?? null);
    setSavedMockupPath(null);
    setBatchResults([]);
    setError(null);
  }

  function clearTemplateSelection() {
    setSelectedCustomIds([]);
    setSelectedCustomId(null);
    setSavedMockupPath(null);
    setPreviewUrl(null);
    setBatchResults([]);
    setError(null);
  }

  function choosePrintPosition(position: PrintPosition) {
    setPrintPosition(position);
    if (shirtDimensions) setMaskRect(getPresetMaskRect(position, printSize));
    setSavedMockupPath(null);
    setError(null);
  }

  function choosePrintSize(size: PrintSize) {
    setPrintSize(size);
    if (shirtDimensions) setMaskRect(getPresetMaskRect(printPosition, size));
    setSavedMockupPath(null);
    setError(null);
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

  function rectDuringDrag(start: MaskDrag, point: Point): MaskRect {
    if (start.mode === "draw") return rectFromPoints(start.point, point);
    return {
      ...start.rect,
      left: Math.max(
        0,
        Math.min(100 - start.rect.width, start.rect.left + point.x - start.point.x),
      ),
      top: Math.max(
        0,
        Math.min(100 - start.rect.height, start.rect.top + point.y - start.point.y),
      ),
    };
  }

  function hasMaskArea(): boolean {
    return maskRect.width > 0 && maskRect.height > 0;
  }

  function startMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (!shirtDimensions) return;
    event.preventDefault();
    const point = pointerPoint(event);
    const isMoving =
      hasMaskArea() &&
      point.x >= maskRect.left &&
      point.x <= maskRect.left + maskRect.width &&
      point.y >= maskRect.top &&
      point.y <= maskRect.top + maskRect.height;
    drawStart.current = {
      point,
      rect: maskRect,
      mode: isMoving ? "move" : "draw",
    };
    if (!isMoving) {
      setMaskRect({ left: point.x, top: point.y, width: 0, height: 0 });
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (drawStart.current) {
      setMaskRect(rectDuringDrag(drawStart.current, pointerPoint(event)));
    }
  }

  function finishMaskDraw(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drawStart.current) return;
    const drag = drawStart.current;
    const rect = rectDuringDrag(drag, pointerPoint(event));
    drawStart.current = null;
    setMaskRect(rect);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.mode === "draw" && (rect.width < 1 || rect.height < 1)) {
      setError("Drag on the shirt photo to draw a larger printable area.");
    } else {
      setError(null);
    }
  }

  function updateMaskCoordinate(field: "left" | "top", value: string) {
    const coordinate = Number(value);
    if (!Number.isFinite(coordinate)) return;
    const max = field === "left" ? 100 - maskRect.width : 100 - maskRect.height;
    setMaskRect((current) => ({
      ...current,
      [field]: Math.max(0, Math.min(max, coordinate)),
    }));
    setSavedMockupPath(null);
    setError(null);
  }

  function updateMaskDimension(field: "width" | "height", value: string) {
    const dimension = Number(value);
    if (!Number.isFinite(dimension)) return;
    const max = field === "width" ? 100 - maskRect.left : 100 - maskRect.top;
    setMaskRect((current) => ({
      ...current,
      [field]: Math.max(0, Math.min(max, dimension)),
    }));
    setSavedMockupPath(null);
    setError(null);
  }

  function makeMaskAreaSquare() {
    if (!shirtDimensions || !hasPrintArea) return;
    const sidePixels = Math.min(areaWidthPixels, areaHeightPixels);
    const width = (sidePixels / shirtDimensions.width) * 100;
    const height = (sidePixels / shirtDimensions.height) * 100;
    const centerX = maskRect.left + maskRect.width / 2;
    const centerY = maskRect.top + maskRect.height / 2;
    setMaskRect({
      left: Math.max(0, Math.min(100 - width, centerX - width / 2)),
      top: Math.max(0, Math.min(100 - height, centerY - height / 2)),
      width,
      height,
    });
    setSavedMockupPath(null);
    setError(null);
  }

  function alignMaskArea(alignment: "left" | "center" | "right") {
    if (!hasMaskArea()) return;
    const left =
      alignment === "left"
        ? 0
        : alignment === "right"
          ? 100 - maskRect.width
          : (100 - maskRect.width) / 2;
    setMaskRect((current) => ({ ...current, left }));
    setSavedMockupPath(null);
    setError(null);
  }

  async function saveTemplate() {
    setError(null);
    if (!shirtPhoto || !shirtDimensions) {
      setError("Choose a shirt photo before saving a template.");
      return;
    }
    if (maskRect.width < 1 || maskRect.height < 1) {
      setError("Choose a print preset or draw a printable area on the photo.");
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
      setSelectedCustomIds((current) => [
        body.id,
        ...current.filter((templateId) => templateId !== body.id),
      ]);
      setSavedMockupPath(null);
      setBatchResults([]);
      setPreviewBusy(false);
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
    const templatesToRender = selectedCustomIds
      .map((id) => savedTemplates.find((template) => template.id === id))
      .filter((template): template is SavedTemplate => Boolean(template));
    if (templatesToRender.length === 0) {
      setError("Select one or more saved custom templates first.");
      return;
    }

    const renderJobs: { template: SavedTemplate; garmentColor: string | null }[] = [];
    for (const template of templatesToRender) {
      if (template.can_recolor === false) {
        renderJobs.push({ template, garmentColor: null });
      } else {
        for (const garmentColor of selectedGarmentColors) {
          renderJobs.push({ template, garmentColor });
        }
      }
    }
    if (renderJobs.length === 0) {
      setError("Select at least one garment color to generate.");
      return;
    }

    setBusy(true);
    setBatchResults([]);
    setBatchProgress({
      current: 1,
      total: renderJobs.length,
      templateName: renderJobs[0].template.name,
      garmentColor: renderJobs[0].garmentColor,
    });
    setPreviewUrl(null);
    setSavedMockupPath(null);
    const results: BatchResult[] = [];
    let hasPreview = false;
    try {
      for (const [index, job] of renderJobs.entries()) {
        const { template, garmentColor } = job;
        setBatchProgress({
          current: index + 1,
          total: renderJobs.length,
          templateName: template.name,
          garmentColor,
        });
        const formData = makeMockupFormData(
          artwork,
          template.id,
          savedTemplates,
          garmentColor,
          fabricFit,
          fabricStrength,
          true,
        );
        if (!formData) {
          results.push({
            templateId: template.id,
            templateName: template.name,
            garmentColor,
            error: "This saved template is no longer available.",
          });
          setBatchResults([...results]);
          continue;
        }

        try {
          const response = await fetch("/api/mockup", {
            method: "POST",
            body: formData,
          });
          if (!response.ok) {
            const body = (await response.json().catch(() => null)) as
              | { error?: string }
              | null;
            throw new Error(body?.error ?? `Could not create ${template.name}.`);
          }
          const savedPath = response.headers.get("X-Mockup-File");
          if (!savedPath) {
            throw new Error("The worker did not confirm that the mockup was saved.");
          }
          const blob = await response.blob();
          if (!blob.size || (blob.type && !blob.type.startsWith("image/"))) {
            throw new Error("The worker returned an invalid mockup image.");
          }
          results.push({
            templateId: template.id,
            templateName: template.name,
            garmentColor,
            savedPath,
          });
          if (!hasPreview) {
            setPreviewUrl(URL.createObjectURL(blob));
            setSavedMockupPath(savedPath);
            hasPreview = true;
          }
        } catch (requestError) {
          results.push({
            templateId: template.id,
            templateName: template.name,
            garmentColor,
            error:
              requestError instanceof Error
                ? requestError.message
                : `Could not create ${template.name}${garmentColor ? ` in ${garmentColor}` : ""}.`,
          });
        }
        setBatchResults([...results]);
      }
      if (results.every((result) => result.error)) {
        setError("No mockups were generated. Review the template errors below and try again.");
      }
    } finally {
      setBusy(false);
      setBatchProgress(null);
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
          <h1>Make your own<br />garment idea <em>real.</em></h1>
          <p className="intro-copy">
            Choose one design and any number of your saved shirt templates.
            Create and save a separate mockup for each.
          </p>
        </div>
        <div className="intro-note">
          <span className="note-number">01 — 03</span>
          <p>Choose design<br />Select templates<br />Save mockups</p>
        </div>
      </section>

      <section className="workspace">
        <form className="setup-panel" onSubmit={saveMockup}>
          <div className="panel-heading">
            <div>
              <span className="step-label">STEP 01</span>
              <h2>Your custom mockup</h2>
            </div>
            <span className="local-tag">SAVED LOCALLY</span>
          </div>

          {hasRecolorableSelection && (
            <section className="garment-color-control" aria-label="Garment colors">
              <div className="garment-color-heading">
                <strong className="garment-color-label">Garment color</strong>
                <span>
                  {selectedGarmentColors.length} selected · preview {customGarmentColor.toUpperCase()}
                </span>
              </div>
              <div className="garment-color-swatches" role="group" aria-label="Choose garment colors">
                {garmentColorOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`garment-color-swatch ${selectedGarmentColors.includes(option.value) ? "is-selected" : ""}`}
                    style={{ "--swatch-color": option.value } as CSSProperties}
                    aria-label={`${selectedGarmentColors.includes(option.value) ? "Remove" : "Add"} ${option.name} garment color`}
                    aria-pressed={selectedGarmentColors.includes(option.value)}
                    disabled={busy || (selectedGarmentColors.includes(option.value) && selectedGarmentColors.length === 1)}
                    onClick={() => toggleGarmentColor(option.value)}
                  />
                ))}
                {customGarmentColors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`garment-color-swatch ${selectedGarmentColors.includes(color) ? "is-selected" : ""}`}
                    style={{ "--swatch-color": color } as CSSProperties}
                    aria-label={`${selectedGarmentColors.includes(color) ? "Remove" : "Add"} custom color ${color}`}
                    aria-pressed={selectedGarmentColors.includes(color)}
                    disabled={busy || (selectedGarmentColors.includes(color) && selectedGarmentColors.length === 1)}
                    onClick={() => toggleGarmentColor(color)}
                  />
                ))}
              </div>
              <small className="garment-color-hint">
                Select multiple colors to generate each version. Templates without recoloring support
                are generated once in their original color.
              </small>
              <div className="garment-color-add">
                <label>
                  <span>Add a color</span>
                  <input
                    type="color"
                    aria-label="Choose a new garment color"
                    value={newGarmentColor}
                    disabled={busy}
                    onChange={(event) => setNewGarmentColor(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || !canAddGarmentColor}
                  onClick={addGarmentColor}
                >
                  Add color
                </button>
              </div>
            </section>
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
                disabled={busy}
                onChange={(event) => {
                  setSavedMockupPath(null);
                  setPreviewBusy(false);
                  setBatchResults([]);
                  setArtwork(event.target.files?.[0] ?? null);
                }}
              />
            </span>
          </label>

          <div className="custom-fields">
            <fieldset className="template-picker">
              <legend>Saved custom templates</legend>
              <div className="template-picker-actions">
                <span>{selectedCustomIds.length} selected</span>
                <div>
                  <button
                    type="button"
                    onClick={selectAllTemplates}
                    disabled={busy || savedTemplates.length === 0}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={clearTemplateSelection}
                    disabled={busy || selectedCustomIds.length === 0}
                  >
                    Clear
                  </button>
                </div>
              </div>
              {savedTemplates.length > 0 ? (
                <div className="template-choice-list">
                  {savedTemplates.map((template) => (
                    <label
                      className={`template-choice ${selectedCustomIds.includes(template.id) ? "is-selected" : ""}`}
                      key={template.id}
                    >
                      <input
                        type="checkbox"
                        checked={selectedCustomIds.includes(template.id)}
                        disabled={busy}
                        onChange={(event) =>
                          toggleTemplateSelection(template.id, event.target.checked)
                        }
                      />
                      <span>
                        <strong>{template.name}</strong>
                        <small>
                          {template.width} × {template.height} px
                          {template.id === selectedCustomId ? " · preview" : ""}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="template-empty-note">
                  Create a shirt template below, then select it here.
                </p>
              )}
              <small className="saved-template-note">
                One design will be applied to each selected template and saved as a separate image.
              </small>
              {selectedCustomTemplate?.can_recolor === false && (
                <small className="saved-template-note">
                  {selectedCustomTemplate.color_mask_error ??
                    "Automatic color detection is unavailable for this photo."}
                </small>
              )}
            </fieldset>

              <div className="template-builder">
                <div className="template-builder-heading">
                  <span className="step-label">NEW TEMPLATE</span>
                  <strong>Set up your shirt photo</strong>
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

                <div className="custom-print-controls">
                  <div className="custom-print-controls-heading">
                    <strong>Print placement &amp; size</strong>
                    <small>Choose a starting preset, then drag the area to adjust it.</small>
                  </div>
                  <fieldset className="position-options">
                    <legend>Where should it print?</legend>
                    <div className="position-buttons">
                      {printPositions.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={printPosition === option.value ? "is-selected" : ""}
                          aria-pressed={printPosition === option.value}
                          disabled={!shirtDimensions}
                          onClick={() => choosePrintPosition(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <label className="print-size-select">
                    <span>
                      <strong>Print size</strong>
                      <small>Standard size guides · proportional preview</small>
                    </span>
                    <select
                      value={printSize}
                      disabled={!shirtDimensions}
                      onChange={(event) => choosePrintSize(event.target.value as PrintSize)}
                    >
                      {printSizes.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label} · {option.detail}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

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
                      <span className="mask-editor-instruction">
                        {hasMaskArea()
                          ? "DRAG INSIDE BOX TO MOVE · OUTSIDE TO REDRAW"
                          : "DRAG TO DRAW PRINT AREA"}
                      </span>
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
                {shirtDimensions && (
                  <div className="mask-position-controls">
                    <div className="mask-position-heading">
                      <strong>Move print area</strong>
                      <small>Drag inside the box or set its coordinates.</small>
                    </div>
                    <div className="mask-shape-summary" aria-live="polite">
                      <div>
                        <strong>
                          {hasPrintArea ? (areaIsSquare ? "Square" : "Not square") : "No area yet"}
                        </strong>
                        <small>
                          {hasPrintArea
                            ? `${Math.round(areaWidthPixels)} × ${Math.round(areaHeightPixels)} px · ${areaAspectRatio.toFixed(2)}:1`
                            : "Draw or choose an area to see its dimensions."}
                        </small>
                      </div>
                      <button
                        className="mask-square-button"
                        type="button"
                        disabled={!hasPrintArea || areaIsSquare}
                        onClick={makeMaskAreaSquare}
                      >
                        Make square
                      </button>
                    </div>
                    <fieldset className="mask-alignment">
                      <legend>Align horizontally on photo</legend>
                      <div className="mask-alignment-buttons">
                        <button
                          type="button"
                          disabled={!hasMaskArea()}
                          onClick={() => alignMaskArea("left")}
                        >
                          Left
                        </button>
                        <button
                          type="button"
                          disabled={!hasMaskArea()}
                          onClick={() => alignMaskArea("center")}
                        >
                          Center
                        </button>
                        <button
                          type="button"
                          disabled={!hasMaskArea()}
                          onClick={() => alignMaskArea("right")}
                        >
                          Right
                        </button>
                      </div>
                    </fieldset>
                    <div className="mask-coordinate-grid">
                      <label className="mask-coordinate-field">
                        <span>Width</span>
                        <span className="mask-coordinate-input">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, 100 - maskRect.left)}
                            step="0.1"
                            aria-label="Print area width"
                            disabled={!hasPrintArea}
                            value={maskRect.width.toFixed(1)}
                            onChange={(event) => updateMaskDimension("width", event.target.value)}
                          />
                          <span>%</span>
                        </span>
                      </label>
                      <label className="mask-coordinate-field">
                        <span>Height</span>
                        <span className="mask-coordinate-input">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, 100 - maskRect.top)}
                            step="0.1"
                            aria-label="Print area height"
                            disabled={!hasPrintArea}
                            value={maskRect.height.toFixed(1)}
                            onChange={(event) => updateMaskDimension("height", event.target.value)}
                          />
                          <span>%</span>
                        </span>
                      </label>
                      <label className="mask-coordinate-field">
                        <span>X · Left</span>
                        <span className="mask-coordinate-input">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, 100 - maskRect.width)}
                            step="0.1"
                            aria-label="Print area X coordinate"
                            disabled={!hasMaskArea()}
                            value={maskRect.left.toFixed(1)}
                            onChange={(event) => updateMaskCoordinate("left", event.target.value)}
                          />
                          <span>%</span>
                        </span>
                      </label>
                      <label className="mask-coordinate-field">
                        <span>Y · Top</span>
                        <span className="mask-coordinate-input">
                          <input
                            type="number"
                            min="0"
                            max={Math.max(0, 100 - maskRect.height)}
                            step="0.1"
                            aria-label="Print area Y coordinate"
                            disabled={!hasMaskArea()}
                            value={maskRect.top.toFixed(1)}
                            onChange={(event) => updateMaskCoordinate("top", event.target.value)}
                          />
                          <span>%</span>
                        </span>
                      </label>
                    </div>
                  </div>
                )}
                <p className="mask-help">
                  Drag outside the box to draw a new print zone; drag inside it to move.
                  Adjust X/Y or align left, center, and right. Shirt recoloring works best
                  with a clear, contrasting background.
                </p>
                <button
                  className="save-template-button"
                  type="button"
                  onClick={saveTemplate}
                  disabled={
                    busy ||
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

          {selectedCustomTemplate && (
            <div className="fabric-fit-settings">
              <label className="fabric-fit-toggle">
                <input
                  type="checkbox"
                  checked={fabricFit}
                  disabled={busy}
                  onChange={(event) => {
                    setSavedMockupPath(null);
                    setBatchResults([]);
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
                    disabled={busy}
                    onChange={(event) => {
                      setSavedMockupPath(null);
                      setBatchResults([]);
                      setFabricStrength(Number(event.target.value));
                    }}
                  />
                </label>
              )}
            </div>
          )}

          <div className="form-divider" />

          {error && <p className="error-message" role="alert">{error}</p>}

          <button
            className="generate-button"
            type="submit"
            disabled={busy || selectedGenerationCount === 0}
          >
            {busy ? (
              <>
                <span className="spinner" />
                {batchProgress
                  ? `Generating ${batchProgress.current} of ${batchProgress.total}: ${batchProgress.templateName} · ${batchProgress.garmentColor ? garmentColorName(batchProgress.garmentColor) : "original color"}…`
                  : "Generating mockups…"}
              </>
            ) : (
              <>
                Generate &amp; save {selectedGenerationCount}{" "}
                {selectedGenerationCount === 1 ? "mockup" : "mockups"}
                <span aria-hidden="true">↗</span>
              </>
            )}
          </button>
          {batchResults.length > 0 && (
            <section className="batch-results" aria-live="polite">
              <div className="batch-results-heading">
                <strong>
                  Saved {batchSuccessCount} of {batchResults.length} mockups
                </strong>
              </div>
              <ul>
                {batchResults.map((result) => (
                  <li
                    className={result.error ? "has-error" : "is-saved"}
                    key={`${result.templateId}-${result.garmentColor ?? "original"}`}
                  >
                    <strong>
                      {result.templateName} ·{" "}
                      {result.garmentColor
                        ? garmentColorName(result.garmentColor)
                        : "original color"}
                    </strong>
                    {result.savedPath ? (
                      <code>{result.savedPath}</code>
                    ) : (
                      <small>{result.error}</small>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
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
                <p>Upload a shirt photo and add artwork to get started.</p>
              </div>
            )}
          </div>
          <div className="preview-footer">
            <div>
              <span className="preview-label">OUTPUT</span>
              <strong>
                {batchProgress
                  ? `Generating ${batchProgress.current} of ${batchProgress.total}`
                  : batchResults.length
                    ? `Saved ${batchSuccessCount} of ${batchResults.length} mockups`
                    : savedMockupPath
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
                Download first saved PNG <span aria-hidden="true">↓</span>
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
