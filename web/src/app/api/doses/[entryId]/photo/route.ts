import { auth } from "@/server/auth";
import { deleteOwnerDosePhoto, readOwnerDosePhoto } from "@/server/services/dose-photo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
export async function GET(_request: Request, context: { params: Promise<{ entryId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401, headers });
  const { entryId } = await context.params;
  if (!entryId || entryId.length > 256) return new Response(null, { status: 404, headers });
  const photo = await readOwnerDosePhoto(session.user.id, entryId);
  if (!photo) return new Response(null, { status: 404, headers });
  return new Response(new Uint8Array(photo).buffer, {
    headers: { ...headers, "Content-Type": "image/jpeg" },
  });
}
export async function DELETE(request: Request, context: { params: Promise<{ entryId: string }> }) {
  // A custom header prevents cross-site form submissions; no CORS is enabled.
  if (request.headers.get("x-dozync-action") !== "delete-photo" ||
      request.headers.get("sec-fetch-site") === "cross-site")
    return new Response(null, { status: 403, headers });
  const session = await auth();
  if (!session?.user?.id) return new Response(null, { status: 401, headers });
  const { entryId } = await context.params;
  if (!entryId || entryId.length > 256) return new Response(null, { status: 404, headers });
  await deleteOwnerDosePhoto(session.user.id, entryId);
  return new Response(null, { status: 204, headers });
}
