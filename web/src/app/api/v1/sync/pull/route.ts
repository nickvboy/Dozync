import { NextResponse } from "next/server";
import { authenticateMobileRequest } from "@/server/auth/mobile-auth";
import { executeDeltaSync } from "@/server/services/sync-service";

export async function GET(request: Request) {
  const mobileAuth = await authenticateMobileRequest(request);
  if (!mobileAuth) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Valid device bearer token required." },
      { status: 401, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  const { searchParams } = new URL(request.url);
  const rawCursor = Number(searchParams.get("cursor") ?? "0");
  const sinceCursor = Number.isInteger(rawCursor) && rawCursor >= 0 ? rawCursor : 0;

  const result = await executeDeltaSync(mobileAuth.accountId, {
    deviceId: mobileAuth.deviceId,
    sinceCursor,
    isFirstSync: sinceCursor === 0,
    timezoneId: searchParams.get("tz") ?? "UTC",
    mutations: [],
  });

  return NextResponse.json(result, {
    status: 200,
    headers: { "X-Dozync-Sync-Protocol": "1" },
  });
}
