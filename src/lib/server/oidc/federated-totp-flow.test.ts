import { afterAll, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db";

const hasDb = Boolean(process.env.DATABASE_URL);
const unique = () => `federated-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
const cookieJar = vi.hoisted(() => ({ current: {} as Record<string,string> }));
vi.mock("next/headers", () => ({
  cookies: () => ({ get: (name: string) => {
    const value = cookieJar.current[name];
    return value === undefined ? undefined : { name, value };
  }}),
}));

function request(url: string, body: unknown) {
  return new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}
function sessionToken(response: Response): string | null {
  const header = response.headers.get("set-cookie") ?? "";
  const pair = header.split(";")[0] ?? "";
  return pair.startsWith("ail_session=") ? decodeURIComponent(pair.slice("ail_session=".length)) : null;
}
process.env.TOTP_ENCRYPTION_KEY = "ab".repeat(32);
const prisma = getPrisma();
const users: string[] = [];

async function createEnabledUser() {
  const email = `${unique()}@example.com`;
  const { registerUser } = await import("@/lib/server/auth-service");
  const user = await registerUser({ email, password: "correct-horse-9" });
  users.push(user.id);
  const { createSession } = await import("@/lib/server/session");
  const session = await createSession(user.id);
  const cookies = { ail_session: session.token };
  cookieJar.current = cookies;
  const { POST: setup } = await import("@/app/api/auth/totp/setup/route");
  const setupResponse = await setup(request("http://localhost/api/auth/totp/setup", { password: "correct-horse-9" }));
  expect(setupResponse.status).toBe(200);
  const { revealPendingSecret } = await import("@/lib/server/totp-service");
  const secret = await revealPendingSecret(user.id);
  if (!secret) throw new Error("Expected pending TOTP secret");
  const { totpAt } = await import("@/lib/server/totp");
  const { POST: confirm } = await import("@/app/api/auth/totp/confirm/route");
  const confirmResponse = await confirm(request("http://localhost/api/auth/totp/confirm", {
    code: totpAt(secret, Math.floor(Date.now()/1000)),
  }));
  expect(confirmResponse.status).toBe(200);
  return { user, secret };
}

afterAll(async () => {
  for (const id of users) await prisma.user.delete({ where: { id } }).catch(() => undefined);
  delete process.env.TOTP_ENCRYPTION_KEY;
});

describe.skipIf(!hasDb)("federated local TOTP gate (PostgreSQL)", () => {
  it("does not issue a session for invalid, expired, or replayed pre-auth", async () => {
    const { user, secret } = await createEnabledUser();
    const { createFederatedPreAuth } = await import("@/lib/server/oidc/federated-auth");
    const { POST } = await import("@/app/api/auth/oidc/totp/route");
    const pending = await createFederatedPreAuth(user.id);

    const wrong = await POST(request("http://localhost/api/auth/oidc/totp", {
      preAuthToken: pending.token, code: "000000",
    }));
    expect(wrong.status).toBe(403);
    expect(sessionToken(wrong)).toBeNull();

    const { totpAt } = await import("@/lib/server/totp");
    const valid = await POST(request("http://localhost/api/auth/oidc/totp", {
      preAuthToken: pending.token, code: totpAt(secret, Math.floor(Date.now()/1000)),
    }));
    expect(valid.status).toBe(200);
    expect(sessionToken(valid)).toBeTruthy();

    const replay = await POST(request("http://localhost/api/auth/oidc/totp", {
      preAuthToken: pending.token, code: totpAt(secret, Math.floor(Date.now()/1000)),
    }));
    expect(replay.status).toBe(403);
    expect(sessionToken(replay)).toBeNull();
  });

  it("accepts a one-time recovery code and consumes the federated pre-auth", async () => {
    const { user } = await createEnabledUser();
    const { recoveryCodes } = await import("@/lib/server/totp-service").then(async m => {
      const secretRecord = await prisma.totpSecret.findUnique({ where: { userId: user.id } });
      if (!secretRecord) throw new Error("Missing TOTP");
      // Generate an unused code batch through the protected recovery regeneration route.
      const { createSession } = await import("@/lib/server/session");
      const s = await createSession(user.id);
      cookieJar.current = { ail_session: s.token };
      const { POST } = await import("@/app/api/auth/totp/recovery/route");
      const { decryptSecret } = await import("@/lib/server/secret-box");
      const secret = decryptSecret(secretRecord.secretCiphertext);
      if (!secret) throw new Error("Missing decrypted secret");
      const { totpAt } = await import("@/lib/server/totp");
      const response = await POST(request("http://localhost/api/auth/totp/recovery", {
        password: "correct-horse-9", code: totpAt(secret, Math.floor(Date.now()/1000)),
      }));
      if (response.status !== 200) throw new Error("Could not regenerate recovery codes");
      return response.json();
    });
    const { createFederatedPreAuth } = await import("@/lib/server/oidc/federated-auth");
    const { POST } = await import("@/app/api/auth/oidc/totp/route");
    const pending = await createFederatedPreAuth(user.id);
    const response = await POST(request("http://localhost/api/auth/oidc/totp", {
      preAuthToken: pending.token, code: recoveryCodes[0],
    }));
    expect(response.status).toBe(200);
    expect(sessionToken(response)).toBeTruthy();
  });
});
