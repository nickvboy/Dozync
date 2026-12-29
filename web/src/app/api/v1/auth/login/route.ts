import { NextResponse } from "next/server";
import { z } from "zod";
import { loginSchema } from "@/lib/domain/schemas";
import { checkRateLimit } from "@/server/auth/mobile-auth";
import { DomainError, loginMobileDevice } from "@/server/services/account-service";

const mobileLoginSchema = loginSchema.extend({
  deviceId: z.string().trim().min(1).max(128).optional(),
});

export async function POST(request: Request) {
  const clientIp = request.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`login:${clientIp}`, 30, 60_000)) {
    return NextResponse.json(
      { error: "TOO_MANY_REQUESTS", message: "Too many login attempts. Please wait a minute." },
      { status: 429, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }

  try {
    const body = (await request.json()) as unknown;
    const parsed = mobileLoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "VALIDATION_ERROR", message: "Invalid login payload." },
        { status: 400, headers: { "X-Dozync-Sync-Protocol": "1" } },
      );
    }

    const result = await loginMobileDevice(parsed.data);
    return NextResponse.json(result, {
      status: 200,
      headers: { "X-Dozync-Sync-Protocol": "1" },
    });
  } catch (err) {
    if (err instanceof DomainError) {
      const status = err.code === "UNAUTHORIZED" ? 401 : 400;
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status, headers: { "X-Dozync-Sync-Protocol": "1" } },
      );
    }
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Authentication failed." },
      { status: 500, headers: { "X-Dozync-Sync-Protocol": "1" } },
    );
  }
}
