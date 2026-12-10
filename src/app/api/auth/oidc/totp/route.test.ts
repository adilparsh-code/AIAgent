import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  peekFederatedPreAuth: vi.fn(),
  consumeFederatedPreAuth: vi.fn(),
  rateLimit: vi.fn(),
  rateLimitIdentity: vi.fn(),
  verifySecondFactorForLogin: vi.fn(),
  createSession: vi.fn(),
  setSessionCookie: vi.fn(),
}));

vi.mock("@/lib/api-error", () => ({
  apiError: vi.fn(() => Response.json({ error: "Internal error" }, { status: 500 })),
}));
vi.mock("@/lib/db", () => ({
  getPrisma: vi.fn(),
  isDbUnavailableError: vi.fn(() => false),
}));
vi.mock("@/lib/server/session", () => ({
  createSession: mocks.createSession,
  setSessionCookie: mocks.setSessionCookie,
}));
vi.mock("@/lib/server/rate-limit", () => ({
  rateLimit: mocks.rateLimit,
  rateLimitIdentity: mocks.rateLimitIdentity,
}));
vi.mock("@/lib/server/totp-service", () => ({
  verifySecondFactorForLogin: mocks.verifySecondFactorForLogin,
}));
vi.mock("@/lib/server/oidc/federated-auth", () => ({
  consumeFederatedPreAuth: mocks.consumeFederatedPreAuth,
  peekFederatedPreAuth: mocks.peekFederatedPreAuth,
}));

import { POST } from "@/app/api/auth/oidc/totp/route";

const pending = { id: "preauth-1", userId: "user-1" };
const allowed = { allowed: true, retryAfterSeconds: 0, scopeExceeded: false };

function request(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/auth/oidc/totp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

describe("POST /api/auth/oidc/totp security boundaries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.peekFederatedPreAuth.mockResolvedValue(pending);
    mocks.consumeFederatedPreAuth.mockResolvedValue(true);
    mocks.rateLimit.mockReturnValue(allowed);
    mocks.rateLimitIdentity.mockReturnValue(allowed);
    mocks.verifySecondFactorForLogin.mockResolvedValue(false);
    mocks.createSession.mockResolvedValue({
      token: "opaque-session-token",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    });
  });

  it("rejects malformed JSON before looking up a pre-auth challenge", async () => {
    const response = await POST(request("{"));

    expect(response.status).toBe(400);
    expect(mocks.peekFederatedPreAuth).not.toHaveBeenCalled();
    expect(mocks.verifySecondFactorForLogin).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects oversized request bodies before any auth or session work", async () => {
    const response = await POST(request(JSON.stringify({
      preAuthToken: "a".repeat(5000),
      code: "123456",
    })));

    expect(response.status).toBe(413);
    expect(mocks.peekFederatedPreAuth).not.toHaveBeenCalled();
    expect(mocks.verifySecondFactorForLogin).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("returns the generic denial for an unknown or expired pre-auth token", async () => {
    mocks.peekFederatedPreAuth.mockResolvedValue(null);

    const response = await POST(request(JSON.stringify({
      preAuthToken: "not-a-live-token",
      code: "123456",
    })));

    expect(response.status).toBe(403);
    expect(mocks.verifySecondFactorForLogin).not.toHaveBeenCalled();
    expect(mocks.consumeFederatedPreAuth).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("consumes a throttled challenge and never invokes TOTP or session issuance", async () => {
    mocks.rateLimit.mockReturnValue({
      allowed: false,
      retryAfterSeconds: 90,
      scopeExceeded: false,
    });

    const response = await POST(request(JSON.stringify({
      preAuthToken: "live-token",
      code: "123456",
    })));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("90");
    expect(mocks.consumeFederatedPreAuth).toHaveBeenCalledWith(pending.id);
    expect(mocks.verifySecondFactorForLogin).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("never issues a local session when the submitted second factor is invalid", async () => {
    const response = await POST(request(JSON.stringify({
      preAuthToken: "live-token",
      code: "000000",
    })));

    expect(response.status).toBe(403);
    expect(mocks.verifySecondFactorForLogin).toHaveBeenCalledWith({
      preAuthUserId: pending.userId,
      code: "000000",
    });
    expect(mocks.consumeFederatedPreAuth).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("rejects a replayed challenge after factor verification without creating a session", async () => {
    mocks.verifySecondFactorForLogin.mockResolvedValue(true);
    mocks.consumeFederatedPreAuth.mockResolvedValue(false);

    const response = await POST(request(JSON.stringify({
      preAuthToken: "replayed-token",
      code: "654321",
    })));

    expect(response.status).toBe(403);
    expect(mocks.consumeFederatedPreAuth).toHaveBeenCalledWith(pending.id);
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();
  });

  it("creates a local session only after factor verification and one-time challenge consumption", async () => {
    const order: string[] = [];
    mocks.verifySecondFactorForLogin.mockImplementation(async () => {
      order.push("factor");
      return true;
    });
    mocks.consumeFederatedPreAuth.mockImplementation(async () => {
      order.push("consume");
      return true;
    });
    mocks.createSession.mockImplementation(async () => {
      order.push("session");
      return {
        token: "opaque-session-token",
        expiresAt: new Date("2030-01-01T00:00:00.000Z"),
      };
    });

    const response = await POST(request(JSON.stringify({
      preAuthToken: "valid-token",
      code: "654321",
    })));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(order).toEqual(["factor", "consume", "session"]);
    expect(mocks.setSessionCookie).toHaveBeenCalledWith(
      expect.any(Response),
      "opaque-session-token",
      new Date("2030-01-01T00:00:00.000Z"),
    );
  });
});
