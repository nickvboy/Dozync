import { NextResponse } from "next/server";
import { z } from "zod";
import { readAnalyticsShareWidget } from "@/server/services/analytics-share";
import { validAnalyticsDate, validAnalyticsMonth } from "@/server/services/analytics-day-details";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const token = z.string().max(100);
const inputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("calendar"), token, month: z.string().refine(validAnalyticsMonth) }),
  z.object({ kind: z.literal("day"), token, date: z.string().refine(validAnalyticsDate),
    cursor: z.number().int().min(0).max(100000).optional() }),
]);
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
export async function POST(request: Request) {
  let input: z.infer<typeof inputSchema>;
  try { input = inputSchema.parse(await request.json()); }
  catch { return NextResponse.json({ error: "Invalid request" }, { status: 400, headers }); }
  const { token: bearer, ...widget } = input;
  const data = await readAnalyticsShareWidget(bearer, widget);
  if (!data) return NextResponse.json({ error: "Link unavailable" }, { status: 404, headers });
  return NextResponse.json(data, { headers });
}