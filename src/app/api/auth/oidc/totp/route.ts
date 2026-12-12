import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { getPrisma, isDbUnavailableError } from "@/lib/db";
import { createSession, setSessionCookie } from "@/lib/server/session";
import { rateLimit, rateLimitIdentity } from "@/lib/server/rate-limit";
import { verifySecondFactorForLogin } from "@/lib/server/totp-service";
import {
  consumeFederatedPreAuth,
  peekFederatedPreAuth,
} from "@/lib/server/oidc/federated-auth";

const MAX_BODY_BYTES = 4_096;

function failed() {
  return NextResponse.json(
    { error: "That code is not correct. Check your authenticator app and try again." },
    { status: 403 },
  );
}

/**
 * POST /api/auth/oidc/totp
 *
 * Completes a durable federated pre-auth challenge. No full session is issued
 * until local TOTP/recovery verification succeeds. The route intentionally
 * does not perform OIDC callback or token validation.
 */
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request body too large" }, { status: 413 });
    let body: { preAuthToken?: unknown; code?: unknown } = {};
    try {
      body = JSON.parse(raw || "{}") as typeof body;
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const pending = await peekFederatedPreAuth(body.preAuthToken);
    if (!pending) return failed();

    const perToken = rateLimit("oidc-totp-login", pending.id, { max: 8, windowMs: 15 * 60 * 1000 });
    const address = rateLimitIdentity(request, "oidc-totp-login", pending.userId, {
      max: 20,
      windowMs: 15 * 60 * 1000,
      scopeMax: 300,
    });
    if (!perToken.allowed || !address.allowed) {
      await consumeFederatedPreAuth(pending.id);
      return NextResponse.json(
        { error: "Too many attempts. Try again later." },
        { status: 429, headers: { "Retry-After": String(Math.max(perToken.retryAfterSeconds, address.retryAfterSeconds)) } },
      );
    }

    const verified = await verifySecondFactorForLogin({ preAuthUserId: pending.userId, code: body.code });
    if (!verified) return failed();

    // Claim the durable pre-auth row only after the local factor succeeds.
    // The conditional update is the cross-instance one-time consume gate.
    if (!(await consumeFederatedPreAuth(pending.id))) return failed();

    const { token, expiresAt } = await createSession(pending.userId);
    const response = NextResponse.json({ ok: true });
    setSessionCookie(response, token, expiresAt);
    return response;
  } catch (error) {
    if (isDbUnavailableError(error)) {
      return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
    }
    return apiError(error, "Federated second-factor verification failed");
  }
}
