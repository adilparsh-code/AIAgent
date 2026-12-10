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

  it("does not enable federation for truthy-looking but unrecognized flag values", () => {
    for (const value of ["enabled", "2", "TRUE-ish", "false", ""]) {
      expect(readOidcClientConfig({
        OIDC_ENABLED: value,
        OIDC_ISSUER: "https://identity.example.com",
        OIDC_CLIENT_ID: "aia-agent",
        OIDC_REDIRECT_URI: "https://agent.example.com/api/oidc/callback",
      })).toEqual({ enabled: false, reason: "disabled" });
    }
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
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "https://user:pass@identity.example.com" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "https://identity.example.com?tenant=one" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "https://identity.example.com#fragment" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_ISSUER: "https://identity.example.com.evil.test" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "http://agent.example.com/api/oidc/callback" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://agent.example.com/*" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://agent.example.com/callback?next=/" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://user:pass@agent.example.com/callback" }).enabled).toBe(false);
    expect(readOidcClientConfig({ ...base, OIDC_REDIRECT_URI: "https://agent.example.com/callback#fragment" }).enabled).toBe(false);
  });

  it("rejects missing and oversized client ids", () => {
    const base = {
      OIDC_ENABLED: "true",
      OIDC_ISSUER: "https://identity.example.com",
      OIDC_REDIRECT_URI: "https://agent.example.com/api/oidc/callback",
    };
    expect(readOidcClientConfig({ ...base, OIDC_CLIENT_ID: " " })).toEqual({
      enabled: false,
      reason: "missing-config",
    });
    expect(readOidcClientConfig({ ...base, OIDC_CLIENT_ID: "x".repeat(201) })).toEqual({
      enabled: false,
      reason: "invalid-config",
    });
  });
});
