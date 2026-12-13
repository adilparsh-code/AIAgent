import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getPrisma } from "@/lib/db";
import { encryptSecret, decryptSecret } from "@/lib/server/secret-box";

const TRANSACTION_TTL_MS = 5 * 60 * 1000;
const PREAUTH_TTL_MS = 5 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function opaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export class FederatedAuthError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "FederatedAuthError";
  }
}

export async function createOidcLoginTransaction(input: {
  issuer: string;
  redirectUri: string;
}): Promise<{ state: string; nonce: string; codeChallenge: string; expiresAt: Date }> {
  if (!input.issuer || !input.redirectUri) throw new FederatedAuthError("Invalid OIDC transaction configuration");
  const state = opaqueToken();
  const nonce = opaqueToken();
  const codeVerifier = opaqueToken() + opaqueToken();
  const codeChallenge = createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  const expiresAt = new Date(Date.now() + TRANSACTION_TTL_MS);

  await getPrisma().oidcLoginTransaction.create({
    data: {
      stateHash: sha256(state),
      nonceHash: sha256(nonce),
      pkceVerifierCiphertext: encryptSecret(codeVerifier),
      issuer: input.issuer,
      redirectUri: input.redirectUri,
      expiresAt,
    },
  });
  return { state, nonce, codeChallenge, expiresAt };
}

/**
 * Look up state without consuming it. The callback must first validate the
 * issuer, signature, audience, nonce, and PKCE response before calling consume.
 */
export async function peekOidcLoginTransaction(state: unknown): Promise<{
  id: string;
  nonceHash: string;
  codeVerifier: string;
  issuer: string;
  redirectUri: string;
  expiresAt: Date;
} | null> {
  if (typeof state !== "string" || !TOKEN_PATTERN.test(state)) return null;
  const record = await getPrisma().oidcLoginTransaction.findUnique({
    where: { stateHash: sha256(state) },
  });
  if (!record || record.consumedAt || record.expiresAt.getTime() <= Date.now()) return null;
  const codeVerifier = decryptSecret(record.pkceVerifierCiphertext);
  if (!codeVerifier) return null;
  return {
    id: record.id,
    nonceHash: record.nonceHash,
    codeVerifier,
    issuer: record.issuer,
    redirectUri: record.redirectUri,
    expiresAt: record.expiresAt,
  };
}

export async function consumeOidcLoginTransaction(id: string): Promise<boolean> {
  const result = await getPrisma().oidcLoginTransaction.updateMany({
    where: { id, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  });
  return result.count === 1;
}

export async function createFederatedPreAuth(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = opaqueToken();
  const expiresAt = new Date(Date.now() + PREAUTH_TTL_MS);
  await getPrisma().federatedPreAuth.create({
    data: { tokenHash: sha256(token), userId, expiresAt },
  });
  return { token, expiresAt };
}

export async function peekFederatedPreAuth(token: unknown): Promise<{ id: string; userId: string } | null> {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
  const record = await getPrisma().federatedPreAuth.findUnique({
    where: { tokenHash: sha256(token) },
    select: { id: true, userId: true, expiresAt: true, consumedAt: true, user: { select: { status: true } } },
  });
  if (!record || record.consumedAt || record.expiresAt.getTime() <= Date.now() || record.user.status !== "ACTIVE") {
    return null;
  }
  return { id: record.id, userId: record.userId };
}

export async function consumeFederatedPreAuth(id: string): Promise<boolean> {
  const result = await getPrisma().federatedPreAuth.updateMany({
    where: { id, consumedAt: null, expiresAt: { gt: new Date() }, user: { status: "ACTIVE" } },
    data: { consumedAt: new Date() },
  });
  return result.count === 1;
}
