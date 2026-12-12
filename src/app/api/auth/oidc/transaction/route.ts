import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { isDbUnavailableError } from "@/lib/db";
import { readOidcClientConfig } from "@/lib/server/oidc/config";
import { createOidcLoginTransaction } from "@/lib/server/oidc/federated-auth";

/**
 * POST /api/auth/oidc/transaction
 *
 * Creates server-side state/nonce/PKCE material for the configured relying
 * party. Only the S256 challenge is returned; the verifier stays encrypted
 * server-side and is never exposed to the browser. Federation remains
 * disabled by default. No provider redirect or token exchange occurs
 * until discovery, signature/JWKS, audience, nonce and callback validation
 * are implemented.
 */
export async function POST() {
  try {
    const result = readOidcClientConfig();
    if (!result.enabled) {
      return NextResponse.json({ error: "Federated login is not configured" }, { status: 404 });
    }

    const transaction = await createOidcLoginTransaction({
      issuer: result.config.issuer,
      redirectUri: result.config.redirectUri,
    });

    return NextResponse.json({
      state: transaction.state,
      nonce: transaction.nonce,
      codeChallenge: transaction.codeChallenge,
      codeChallengeMethod: "S256",
      expiresAt: transaction.expiresAt.toISOString(),
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (isDbUnavailableError(error)) {
      return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 });
    }
    return apiError(error, "Unable to create federated login transaction");
  }
}
