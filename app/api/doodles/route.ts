import { NextResponse } from "next/server";
import { addDoodle, listDoodles, resetDoodles } from "@/lib/doodleStore";
import { moderateDoodle } from "@/lib/moderation";
import type { AnimationStyle, CreateDoodlePayload } from "@/lib/types";

const VALID_ANIMATIONS = new Set<AnimationStyle>([
  "float",
  "swim",
  "bounce",
  "orbit",
  "dance",
  "wiggle",
]);

export async function GET() {
  const doodles = await listDoodles();
  return NextResponse.json(
    { doodles },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Partial<CreateDoodlePayload>;

    if (
      !body.imageDataUrl ||
      typeof body.imageDataUrl !== "string" ||
      (!body.imageDataUrl.startsWith("data:image/png;base64,") &&
        !body.imageDataUrl.startsWith("data:image/webp;base64,") &&
        !body.imageDataUrl.startsWith("data:image/jpeg;base64,"))
    ) {
      return NextResponse.json(
        { error: "A valid doodle image data URL is required." },
        { status: 400 }
      );
    }

    // Keep individual doodle payloads reasonably sized (~1.5MB max)
    if (body.imageDataUrl.length > 1_500_000) {
      return NextResponse.json(
        { error: "Doodle image is too large." },
        { status: 413 }
      );
    }

    const title =
      typeof body.title === "string" ? body.title : "Untitled Doodle";
    const artist = typeof body.artist === "string" ? body.artist : "Anonymous";

    // Run Gemini Vision moderation before accepting the doodle onto the mural
    const moderation = await moderateDoodle({
      imageDataUrl: body.imageDataUrl,
      title,
      artist,
    });

    if (!moderation.allowed) {
      return NextResponse.json(
        {
          error: moderation.reason,
          moderation,
        },
        { status: 422 }
      );
    }

    const animation: AnimationStyle =
      body.animation && VALID_ANIMATIONS.has(body.animation)
        ? body.animation
        : "float";

    const created = await addDoodle({
      title,
      artist,
      imageDataUrl: body.imageDataUrl,
      animation,
      speed: typeof body.speed === "number" ? body.speed : 1,
      scale: typeof body.scale === "number" ? body.scale : 1,
      accentColor:
        typeof body.accentColor === "string" ? body.accentColor : "#38bdf8",
      buildingId:
        typeof body.buildingId === "string" && body.buildingId.trim()
          ? body.buildingId.trim()
          : undefined,
      buildingName:
        typeof body.buildingName === "string" && body.buildingName.trim()
          ? body.buildingName.trim()
          : undefined,
      surface:
        body.surface &&
        typeof body.surface.wallId === "string" &&
        Array.isArray(body.surface.bl) &&
        Array.isArray(body.surface.br) &&
        Array.isArray(body.surface.tl) &&
        Array.isArray(body.surface.tr) &&
        Array.isArray(body.surface.center) &&
        Array.isArray(body.surface.normal)
          ? body.surface
          : undefined,
    });

    return NextResponse.json({ doodle: created }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Failed to submit doodle." },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const doodles = await resetDoodles();
  return NextResponse.json({ doodles });
}
