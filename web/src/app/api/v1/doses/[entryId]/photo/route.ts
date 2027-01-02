import { NextResponse } from "next/server";
import { authenticateMobileRequest, checkRateLimit } from "@/server/auth/mobile-auth";
import { readLimitedPhoto, saveDosePhoto } from "@/server/services/dose-photo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function PUT(request: Request, context: { params: Promise<{ entryId: string }> }) {
  const auth = await authenticateMobileRequest(request);
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit("dose-photo:" + auth.accountId, 120, 60_000))
    return NextResponse.json({ error: "Rate limited" }, { status: 429 });
  const { entryId } = await context.params;
  if (!entryId || entryId.length > 256 || request.headers.get("content-type")?.split(";")[0] !== "image/jpeg")
    return NextResponse.json({ error: "Invalid photo" }, { status: 400 });
  const jpeg = await readLimitedPhoto(request);
  if (!jpeg) return NextResponse.json({ error: "Invalid photo" }, { status: 400 });
  if (!await saveDosePhoto(auth.accountId, entryId, jpeg))
    return NextResponse.json({ error: "Dose unavailable" }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
