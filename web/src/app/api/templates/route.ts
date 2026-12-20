import { NextResponse } from "next/server";

const workerUrl = process.env.MOCKUP_WORKER_URL ?? "http://127.0.0.1:8000";
const maxUploadBytes = 16 * 1024 * 1024;
const placementFields = ["left", "top", "width", "height"] as const;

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

export async function GET() {
  try {
    const response = await fetch(`${workerUrl}/templates`, { cache: "no-store" });
    const body = await response.json();
    return NextResponse.json(body, { status: response.status });
  } catch (error) {
    console.error("Could not load custom templates:", error);
    return NextResponse.json(
      { error: "GIMP worker is offline. Start it with the command in the README." },
      { status: 503 },
    );
  }
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Could not read the template upload." }, { status: 400 });
  }

  const shirtImage = form.get("shirt_image");
  const name = form.get("name");
  if (!isFile(shirtImage) || !validImage(shirtImage)) {
    return NextResponse.json(
      { error: "Upload a readable shirt image under 16 MB." },
      { status: 400 },
    );
  }
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60) {
    return NextResponse.json(
      { error: "Template name must be between 1 and 60 characters." },
      { status: 400 },
    );
  }

  const placement: Record<(typeof placementFields)[number], number> = {
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  };
  for (const field of placementFields) {
    const value = form.get(field);
    if (typeof value !== "string" || !value.trim() || !Number.isFinite(Number(value))) {
      return NextResponse.json(
        { error: "Set all print-area values before saving the template." },
        { status: 400 },
      );
    }
    placement[field] = Number(value);
  }
  const { left, top, width, height } = placement;
  if (
    [left, top, width, height].some((value) => value < 0 || value > 100) ||
    width === 0 ||
    height === 0 ||
    left + width > 100 ||
    top + height > 100
  ) {
    return NextResponse.json(
      { error: "The drawn print area must fit within the shirt photo." },
      { status: 400 },
    );
  }

  const forwarded = new FormData();
  forwarded.set("shirt_image", shirtImage);
  forwarded.set("name", name.trim());
  for (const [field, value] of Object.entries(placement)) {
    forwarded.set(field, String(value));
  }

  try {
    const response = await fetch(`${workerUrl}/templates`, {
      method: "POST",
      body: forwarded,
      cache: "no-store",
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      return NextResponse.json(
        { error: body?.detail ?? "Could not create the custom template." },
        { status: response.status },
      );
    }
    return NextResponse.json(body);
  } catch (error) {
    console.error("Could not create custom template:", error);
    return NextResponse.json(
      { error: "GIMP worker is offline. Start it with the command in the README." },
      { status: 503 },
    );
  }
}
