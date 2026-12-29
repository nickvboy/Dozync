import { NextResponse } from "next/server";
import { z } from "zod";
import { registerSchema } from "@/lib/domain/schemas";
import { checkRateLimit } from "@/server/auth/mobile-auth";
import { DomainError, registerAccount } from "@/server/services/account-service";

export async function POST(request: Request) {
  const clientIp = request.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`register:${clientIp}`, 20, 60_000)) {
    return NextResponse.json(
      { error: "TOO_MANY_REQUESTS", message: "Too many registration attempts. Please try again later." },
      { status: 429, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  try {
    const body = (await request.json()) as unknown;
    const parsed = registerSchema.extend({
      deviceId: z.string().trim().min(1).max(128).optional(),
      createInitialProfile: z.boolean().optional(),
    }).safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: "Invalid registration input.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400, headers: { "X-Dozync-Sync-Protocol": "1" } },
      );
    }

    const result = await registerAccount({
      email: parsed.data.email,
      password: parsed.data.password,
      displayName: parsed.data.displayName,
      deviceId: parsed.data.deviceId,
      deviceName: parsed.data.deviceName,
      platform: parsed.data.platform,
      createInitialProfile: parsed.data.platform !== "ANDROID" && parsed.data.createInitialProfile !== false,
    });

    return NextResponse.json(result, {
      status: 201,
      headers: { "X-Dozync-Sync-Protocol": "1" },
    });
  } catch (err) {
    if (err instanceof DomainError) {
      const status =
        err.code === "CONFLICT" ? 409 : err.code === "UNAUTHORIZED" ? 401 : 400;
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status, headers: { "X-Dozync-Sync-Protocol": "1" } },
      );
    }
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to complete registration." },
      { status: 500, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }
}
