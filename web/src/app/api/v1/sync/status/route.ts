import { NextResponse } from "next/server";
import { authenticateMobileRequest } from "@/server/auth/mobile-auth";
import { getSyncDashboardState } from "@/server/services/account-service";

export async function GET(request: Request) {
  const mobileAuth = await authenticateMobileRequest(request);
  if (!mobileAuth) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Valid device bearer token required." },
      { status: 401, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  const state = await getSyncDashboardState(mobileAuth.accountId);
  return NextResponse.json(
    {
      protocolVersion: 1,
      deviceId: mobileAuth.deviceId,
      syncRevision: state.account.syncRevision,
      consentScopes: state.consent,
      unresolvedConflictCount: state.unresolvedConflictCount,
    },
    { status: 200, headers: { "X-Dozync-Sync-Protocol": "1" } },
  );
}
