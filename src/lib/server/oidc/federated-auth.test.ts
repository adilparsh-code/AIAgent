import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  transactionCreate: vi.fn(),
  transactionFindUnique: vi.fn(),
  transactionUpdateMany: vi.fn(),
  preAuthCreate: vi.fn(),
  preAuthFindUnique: vi.fn(),
  preAuthUpdateMany: vi.fn(),
  encryptSecret: vi.fn((value: string) => `enc:${value}`),
  decryptSecret: vi.fn((value: string) => value.startsWith("enc:") ? value.slice(4) : null),
}));

vi.mock("@/lib/db", () => ({
  getPrisma: () => ({
    oidcLoginTransaction: {
      create: mocks.transactionCreate,
      findUnique: mocks.transactionFindUnique,
      updateMany: mocks.transactionUpdateMany,
    },
    federatedPreAuth: {
      create: mocks.preAuthCreate,
      findUnique: mocks.preAuthFindUnique,
      updateMany: mocks.preAuthUpdateMany,
    },
  }),
}));
vi.mock("@/lib/server/secret-box", () => ({
  encryptSecret: mocks.encryptSecret,
  decryptSecret: mocks.decryptSecret,
}));

import {
  consumeFederatedPreAuth,
  consumeOidcLoginTransaction,
  createFederatedPreAuth,
  createOidcLoginTransaction,
  peekFederatedPreAuth,
  peekOidcLoginTransaction,
} from "./federated-auth";

describe("durable federated auth primitives", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores only hashes of state and nonce and encrypts the PKCE verifier", async () => {
    mocks.transactionCreate.mockResolvedValue({});
    const result = await createOidcLoginTransaction({
      issuer: "https://identity.example.com",
      redirectUri: "https://agent.example.com/api/oidc/callback",
    });
    const stored = mocks.transactionCreate.mock.calls[0]?.[0]?.data;
    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored.stateHash).not.toBe(result.state);
    expect(stored.nonceHash).not.toBe(result.nonce);
    const verifier = mocks.encryptSecret.mock.calls[0]?.[0];
    expect(typeof verifier).toBe("string");
    expect(result.codeChallenge).toBe(createHash("sha256").update(verifier, "ascii").digest("base64url"));
    expect(result).not.toHaveProperty("codeVerifier");
    expect(stored.pkceVerifierCiphertext).toBe(`enc:${verifier}`);
    expect(stored).not.toHaveProperty("codeVerifier");
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("returns PKCE material only for a live, unconsumed transaction", async () => {
    const now = new Date(Date.now() + 60_000);
    mocks.transactionFindUnique.mockResolvedValue({
      id: "txn",
      nonceHash: "nonce-hash",
      pkceVerifierCiphertext: "enc:verifier",
      issuer: "https://identity.example.com",
      redirectUri: "https://agent.example.com/callback",
      expiresAt: now,
      consumedAt: null,
    });
    const pending = await peekOidcLoginTransaction("a".repeat(43));
    expect(pending?.codeVerifier).toBe("verifier");
    expect(mocks.transactionFindUnique).toHaveBeenCalledWith({
      where: { stateHash: expect.any(String) },
    });
  });

  it("rejects malformed, expired, consumed, or undecryptable transaction state", async () => {
    expect(await peekOidcLoginTransaction("bad state")).toBeNull();
    mocks.transactionFindUnique.mockResolvedValue({
      id: "expired", nonceHash: "n", pkceVerifierCiphertext: "enc:v",
      issuer: "https://identity.example.com", redirectUri: "https://agent.example.com/cb",
      expiresAt: new Date(Date.now() - 1000), consumedAt: null,
    });
    expect(await peekOidcLoginTransaction("b".repeat(43))).toBeNull();
    mocks.transactionFindUnique.mockResolvedValue({
      id: "consumed", nonceHash: "n", pkceVerifierCiphertext: "enc:v",
      issuer: "https://identity.example.com", redirectUri: "https://agent.example.com/cb",
      expiresAt: new Date(Date.now() + 1000), consumedAt: new Date(),
    });
    expect(await peekOidcLoginTransaction("c".repeat(43))).toBeNull();
  });

  it("consumes an OIDC transaction using an atomic conditional update", async () => {
    mocks.transactionUpdateMany.mockResolvedValue({ count: 1 });
    expect(await consumeOidcLoginTransaction("txn")).toBe(true);
    expect(mocks.transactionUpdateMany).toHaveBeenCalledWith({
      where: { id: "txn", consumedAt: null, expiresAt: { gt: expect.any(Date) } },
      data: { consumedAt: expect.any(Date) },
    });
    mocks.transactionUpdateMany.mockResolvedValue({ count: 0 });
    expect(await consumeOidcLoginTransaction("txn")).toBe(false);
  });

  it("stores only a hash for federated pre-auth and returns the raw token once", async () => {
    mocks.preAuthCreate.mockResolvedValue({});
    const result = await createFederatedPreAuth("user-1");
    const stored = mocks.preAuthCreate.mock.calls[0]?.[0]?.data;
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored.tokenHash).not.toBe(result.token);
    expect(stored.userId).toBe("user-1");
    expect(stored).not.toHaveProperty("token");
  });

  it("allows lookup only for active user and unconsumed unexpired pre-auth", async () => {
    mocks.preAuthFindUnique.mockResolvedValue({
      id: "pre-1", userId: "user-1", expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null, user: { status: "ACTIVE" },
    });
    expect(await peekFederatedPreAuth("d".repeat(43))).toEqual({ id: "pre-1", userId: "user-1" });
    mocks.preAuthFindUnique.mockResolvedValue({
      id: "pre-1", userId: "user-1", expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null, user: { status: "DISABLED" },
    });
    expect(await peekFederatedPreAuth("d".repeat(43))).toBeNull();
    expect(await peekFederatedPreAuth("bad token")).toBeNull();
  });

  it("consumes federated pre-auth only once with an atomic conditional update", async () => {
    mocks.preAuthUpdateMany.mockResolvedValue({ count: 1 });
    expect(await consumeFederatedPreAuth("pre-1")).toBe(true);
    expect(mocks.preAuthUpdateMany).toHaveBeenCalledWith({
      where: { id: "pre-1", consumedAt: null, expiresAt: { gt: expect.any(Date) }, user: { status: "ACTIVE" } },
      data: { consumedAt: expect.any(Date) },
    });
    mocks.preAuthUpdateMany.mockResolvedValue({ count: 0 });
    expect(await consumeFederatedPreAuth("pre-1")).toBe(false);
  });
});
