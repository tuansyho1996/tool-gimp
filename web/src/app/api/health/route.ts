import { NextResponse } from "next/server";

export async function GET() {
  try {
    const response = await fetch(
      `${process.env.MOCKUP_WORKER_URL ?? "http://127.0.0.1:8000"}/health`,
      { cache: "no-store" },
    );
    if (!response.ok) {
      return NextResponse.json({ status: "offline" }, { status: 503 });
    }
    return NextResponse.json({ status: "ready" });
  } catch {
    return NextResponse.json({ status: "offline" }, { status: 503 });
  }
}
