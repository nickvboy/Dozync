import { NextResponse } from "next/server";
import { z } from "zod";
import { ANALYTICS_RANGES } from "@/lib/domain/analytics-ranges";
import { readAnalyticsShare } from "@/server/services/analytics-share";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const inputSchema = z.object({ token: z.string().max(100), range: z.enum(ANALYTICS_RANGES) });
const headers = {
  "Cache-Control": "private, no-store, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
export async function POST(request: Request) {
  let input: z.infer<typeof inputSchema>;
  try { input = inputSchema.parse(await request.json()); }
  catch { return NextResponse.json({ error: "Invalid request" }, { status: 400, headers }); }
  const data = await readAnalyticsShare(input.token, input.range);
  if (!data) return NextResponse.json({ error: "Link unavailable" }, { status: 404, headers });
  return NextResponse.json(data, { headers });
}
