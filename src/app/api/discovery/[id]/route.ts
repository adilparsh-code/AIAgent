import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { isDbUnavailableError } from "@/lib/db";
import { safeId } from "@/lib/discovery-input";
import { discoveryRepository } from "@/lib/server/repositories/discovery";
import { requireUser } from "@/lib/server/authz";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: rawId } = await params;
    const user = await requireUser();
    const id = safeId(rawId);
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    // Owner-scoped: another user's discovery run is "not found".
    const run = await discoveryRepository.getByIdForOwner(id, user.id);
    if (!run) {
      return NextResponse.json({ error: "Discovery run not found" }, { status: 404 });
    }
    return NextResponse.json(run);
  } catch (error) {
    if (isDbUnavailableError(error)) {
      return NextResponse.json(
        { error: "DATABASE_URL is not configured — discovery runs cannot be loaded without persistence" },
        { status: 503 },
      );
    }
    return apiError(error, "Failed to load discovery run");
  }
}
