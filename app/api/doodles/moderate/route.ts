import { NextResponse } from "next/server";
import { moderateDoodle } from "@/lib/moderation";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      imageDataUrl?: string;
      title?: string;
      artist?: string;
    };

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

    if (body.imageDataUrl.length > 1_500_000) {
      return NextResponse.json(
        { error: "Doodle image is too large." },
        { status: 413 }
      );
    }

    const moderation = await moderateDoodle({
      imageDataUrl: body.imageDataUrl,
      title: typeof body.title === "string" ? body.title : "",
      artist: typeof body.artist === "string" ? body.artist : "",
    });

    if (!moderation.allowed) {
      return NextResponse.json(
        {
          allowed: false,
          error: moderation.reason,
          moderation,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({ allowed: true, moderation });
  } catch {
    return NextResponse.json(
      { error: "Unable to verify doodle safety right now. Please try again." },
      { status: 500 }
    );
  }
}
