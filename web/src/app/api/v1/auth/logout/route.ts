import { NextResponse } from "next/server";
import { authenticateMobileRequest } from "@/server/auth/mobile-auth";
import { revokeDeviceToken } from "@/server/services/account-service";

export async function POST(request: Request) {
  const mobileAuth = await authenticateMobileRequest(request);
  if (!mobileAuth) {
    return NextResponse.json(
      { error: "UNAUTHORIZED", message: "Invalid or revoked device token." },
      { status: 401, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  await revokeDeviceToken(mobileAuth.accountId, mobileAuth.deviceRecordId);
  return NextResponse.json(
    { status: "revoked", deviceId: mobileAuth.deviceId },
    { status: 200, headers: { "X-Dozync-Sync-Protocol": "1" } },
  );
}
