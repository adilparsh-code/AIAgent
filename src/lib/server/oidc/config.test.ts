import { describe, expect, it } from "vitest";
import { readOidcClientConfig } from "./config";

describe("readOidcClientConfig", () => {
  it("keeps SSO disabled by default", () => {
    expect(readOidcClientConfig({})).toEqual({ enabled: false, reason: "disabled" });
  });

  it("fails closed for incomplete configuration", () => {
    expect(readOidcClientConfig({ OIDC_ENABLED: "true" })).toEqual({
      enabled: false,
      reason: "missing-config",
    });
  });

  it("accepts only canonical HTTPS issuer and exact HTTPS callback", () => {
    const base = {
      OIDC_ENABLED: "true",
      OIDC_CLIENT_ID: "aia-agent",
      OIDC_ISSUER: "https://identity.example.com",
      OIDC_REDIRECT_URI: "https://agent.example.com/api/oidc/callback",
    };
    expect(readOidcClientConfig(base).enabled).toBe(true);
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "http://identity.example.com" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "https://identity.example.com/tenant" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://agent.example.com/*" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://agent.example.com/callback?next=/" }).enabled).toBe(false);
  });
});
