import { NextResponse } from "next/server";
import { getDbHealth } from "@/server/services/medication-service";

export async function GET() {
  try {
    await getDbHealth();
    return NextResponse.json(
      {
        status: "ok",
        service: "dozync-backend",
        version: "0.1.0",
        syncProtocolVersion: 1,
        timestamp: new Date().toISOString(),
      },
      {
        status: 200,
        headers: { "X-Dozync-Sync-Protocol": "1" },
      },
    );
  } catch {
    return NextResponse.json(
      {
        status: "degraded",
        error: "DATABASE_UNAVAILABLE",
        message: "Database connectivity check failed.",
      },
      {
        status: 503,
        headers: { "X-Dozync-Sync-Protocol": "1" },
      },
    );
  }
}
