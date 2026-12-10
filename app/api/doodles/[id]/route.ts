import { NextResponse } from "next/server";
import { deleteDoodle } from "@/lib/doodleStore";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const removed = await deleteDoodle(id);
  if (!removed) {
    return NextResponse.json({ error: "Doodle not found" }, { status: 404 });
  }
  return NextResponse.json({ deleted: true, id });
}
