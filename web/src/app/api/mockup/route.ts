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

  const forwarded = new FormData();
  forwarded.set("artwork", artwork);
  forwarded.set("template", template);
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
    return new Response(await response.arrayBuffer(), {
      headers: {
        "Content-Type": "image/png",
        "Content-Disposition": 'attachment; filename="mockup.png"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Could not reach the local GIMP worker:", error);
    return NextResponse.json(
      { error: "GIMP worker is offline. Start it with the command in the README." },
      { status: 503 },
    );
  }
}
