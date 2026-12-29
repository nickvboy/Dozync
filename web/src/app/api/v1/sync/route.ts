import { NextResponse } from "next/server";
import { syncRequestSchema } from "@/lib/domain/schemas";
import { authenticateMobileRequest, checkRateLimit } from "@/server/auth/mobile-auth";
import { executeDeltaSync } from "@/server/services/sync-service";

export async function POST(request: Request) {
  const mobileAuth = await authenticateMobileRequest(request);
  if (!mobileAuth) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Valid device bearer token required." },
      { status: 401, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  if (!checkRateLimit(`sync:${mobileAuth.accountId}`, 120, 60_000)) {
    return NextResponse.json(
      { error: "TOO_MANY_REQUESTS", message: "Sync rate limit exceeded; retry with backoff." },
      { status: 429, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  try {
    const body = (await request.json()) as unknown;
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: "Invalid sync payload.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400, headers: { "X-Dozync-Sync-Protocol": "1" } },
      );
    }

    const syncResult = await executeDeltaSync(mobileAuth.accountId, {
      ...parsed.data,
      deviceId: mobileAuth.deviceId,
    });

    return NextResponse.json(syncResult, {
      status: 200,
      headers: { "X-Dozync-Sync-Protocol": "1" },
    });
  } catch {
    return NextResponse.json(
      { error: "SYNC_ERROR", message: "Failed to process sync request." },
      { status: 500, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }
}
