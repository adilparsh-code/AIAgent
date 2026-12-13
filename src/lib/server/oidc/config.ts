import "server-only";

/**
 * OIDC relying-party configuration.
 *
 * Local password login and local sessions do not depend on this module.
 * Until all required values are present and valid, federation remains disabled.
 */

export interface OidcClientConfig {
  issuer: string;
  clientId: string;
  redirectUri: string;
}

export type OidcClientConfigResult =
  | { enabled: false; reason: "disabled" | "missing-config" | "invalid-config" }
  | { enabled: true; config: OidcClientConfig };

function isTruthy(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

function canonicalIssuer(value: string): string | null {
  if (!value || value.length > 512) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    if (url.origin !== value.replace(/\/$/, "")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function exactCallback(value: string): string | null {
  if (!value || value.length > 1024 || value.includes("*")) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return url.toString() === value ? value : null;
  } catch {
    return null;
  }
}

export type OidcClientEnv = Readonly<{
  OIDC_ENABLED?: string;
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_REDIRECT_URI?: string;
}>;

function processOidcClientEnv(): OidcClientEnv {
  return {
    OIDC_ENABLED: process.env.OIDC_ENABLED,
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
    OIDC_REDIRECT_URI: process.env.OIDC_REDIRECT_URI,
  };
}

export function readOidcClientConfig(
  env: OidcClientEnv = processOidcClientEnv(),
): OidcClientConfigResult {
  if (!isTruthy(env.OIDC_ENABLED)) return { enabled: false, reason: "disabled" };

  const issuerRaw = env.OIDC_ISSUER?.trim() ?? "";
  const clientId = env.OIDC_CLIENT_ID?.trim() ?? "";
  const redirectRaw = env.OIDC_REDIRECT_URI?.trim() ?? "";

  if (!issuerRaw || !clientId || !redirectRaw) {
    return { enabled: false, reason: "missing-config" };
  }

  const issuer = canonicalIssuer(issuerRaw);
  const redirectUri = exactCallback(redirectRaw);
  if (!issuer || !redirectUri || clientId.length > 200) {
    return { enabled: false, reason: "invalid-config" };
  }

  return { enabled: true, config: { issuer, clientId, redirectUri } };
}
