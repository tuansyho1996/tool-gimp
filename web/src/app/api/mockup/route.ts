import { NextResponse } from "next/server";

export const maxDuration = 300;

const workerUrl = process.env.MOCKUP_WORKER_URL ?? "http://127.0.0.1:8000";
const allowedTemplates = new Set([
  "white-shirt",
  "black-shirt",
  "hoodie",
]);
const maxUploadBytes = 16 * 1024 * 1024;

function isFile(value: FormDataEntryValue | null): value is File {
  return value instanceof File;
}

function validImage(file: File): boolean {
  return (
    (!file.type || file.type.startsWith("image/")) &&
    file.size > 0 &&
    file.size <= maxUploadBytes
  );
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Could not read the upload. Please try again with image files." },
      { status: 400 },
    );
  }

  const artwork = form.get("artwork");
  const template = form.get("template");
  if (!isFile(artwork) || !validImage(artwork)) {
    return NextResponse.json(
      { error: "Upload a readable image under 16 MB." },
      { status: 400 },
    );
  }
  if (
    typeof template !== "string" ||
    (!allowedTemplates.has(template) && !/^custom:[a-f0-9]{32}$/.test(template))
  ) {
    return NextResponse.json({ error: "Choose a valid garment template." }, { status: 400 });
  }
  const color = form.get("color");
  if (
    color !== null &&
    (typeof color !== "string" ||
      !/^#[0-9a-fA-F]{6}$/.test(color))
  ) {
    return NextResponse.json(
      { error: "Choose a valid garment color." },
      { status: 400 },
    );
  }
  const fabricFit = form.get("fabric_fit");
  if (
    fabricFit !== null &&
    (typeof fabricFit !== "string" ||
      (fabricFit !== "true" && fabricFit !== "false"))
  ) {
    return NextResponse.json(
      { error: "Choose whether to fit artwork to shirt folds." },
      { status: 400 },
    );
  }
  const fabricStrength = form.get("fabric_strength");
  if (
    fabricStrength !== null &&
    (typeof fabricStrength !== "string" ||
      !Number.isFinite(Number(fabricStrength)) ||
      Number(fabricStrength) < 0 ||
      Number(fabricStrength) > 1.5)
  ) {
    return NextResponse.json(
      { error: "Fabric-fit strength must be between 0 and 1.5." },
      { status: 400 },
    );
  }

  const forwarded = new FormData();
  forwarded.set("artwork", artwork);
  forwarded.set("template", template);
  if (typeof color === "string") forwarded.set("color", color);
  const saveToOutput = form.get("save_to_output") === "true";
  forwarded.set("save_to_output", String(saveToOutput));
  if (fabricFit !== null) forwarded.set("fabric_fit", fabricFit);
  if (fabricStrength !== null) forwarded.set("fabric_strength", fabricStrength);
  for (const field of ["left", "top", "width", "height"]) {
    const value = form.get(field);
    if (typeof value === "string") forwarded.set(field, value);
  }

  try {
    const response = await fetch(`${workerUrl}/mockup`, {
      method: "POST",
      body: forwarded,
      cache: "no-store",
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as
        | { detail?: string }
        | null;
      return NextResponse.json(
        { error: body?.detail ?? "The GIMP worker could not create the mockup." },
        { status: response.status },
      );
    }
    if (
      typeof color === "string" &&
      response.headers.get("X-Garment-Color")?.toLowerCase() !== color.toLowerCase()
    ) {
      await response.body?.cancel();
      return NextResponse.json(
        { error: "The GIMP worker needs restarting before it can apply garment colors." },
        { status: 502 },
      );
    }
    if (template.startsWith("custom:")) {
      const appliedFabricFit = response.headers.get("X-Fabric-Fit");
      const appliedFabricStrength = Number(
        response.headers.get("X-Fabric-Strength"),
      );
      if (
        appliedFabricFit !== (fabricFit ?? "true") ||
        !Number.isFinite(appliedFabricStrength) ||
        Math.abs(appliedFabricStrength - Number(fabricStrength ?? "0.75")) > 0.001
      ) {
        await response.body?.cancel();
        return NextResponse.json(
          { error: "Restart the GIMP worker to apply shirt-fold fitting." },
          { status: 502 },
        );
      }
    }
    const savedPath = response.headers.get("X-Mockup-File");
    if (saveToOutput && !savedPath) {
      return NextResponse.json(
        { error: "The GIMP worker needs restarting before it can save mockups." },
        { status: 502 },
      );
    }
    const headers = new Headers({
      "Content-Type": "image/png",
      "Content-Disposition":
        response.headers.get("Content-Disposition") ??
        'inline; filename="mockup.png"',
      "Cache-Control": "no-store",
    });
    if (savedPath) headers.set("X-Mockup-File", savedPath);
    return new Response(await response.arrayBuffer(), { headers });
  } catch (error) {
    console.error("Could not reach the local GIMP worker:", error);
    return NextResponse.json(
      { error: "GIMP worker is offline. Start it with the command in the README." },
      { status: 503 },
    );
  }
}
