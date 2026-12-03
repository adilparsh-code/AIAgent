# SSO-1A — AIAgent OIDC Relying Party Specification

Status: DESIGN ONLY — no runtime implementation in this milestone.
Repository: `adilparsh-code/AIAgent`
Baseline branch: `main`
Design branch: `docs/sso-1a-oidc-architecture`

## 1. Purpose and non-goals

Add an optional “Continue with AI Income Lab” sign-in using the AI Income Lab application as a narrowly scoped OIDC provider. Keep AIAgent's existing email/password registration, login, session, multi-tenancy, authorization, and optional per-user TOTP workflows intact.

The provider authenticates one operator identity. This client must not turn that identity into blanket access to all AIAgent users, resources, tenants, integrations, or roles. No shared database, shared cookie, password synchronization, automatic role elevation, or replacement of local authentication.

## 2. Existing AIAgent authentication to preserve

Current behavior:
- `User` is a multi-user record with unique email, scrypt `passwordHash`, role `USER|ADMIN`, and status `ACTIVE|DISABLED`.
- `registerUser()` always creates `USER`; API response uses a safe public-user projection.
- `Session` stores SHA-256 token hash, user relation and expiry; browser receives HttpOnly `ail_session` cookie (Secure in production, SameSite=Lax), seven-day default TTL.
- `getSessionContext()` resolves identity from the session cookie and rejects expired or disabled users.
- Optional per-user TOTP can gate local password login. If enabled, password verification returns only a short-lived pre-auth token; a full local session is issued only after successful TOTP/recovery-code verification.
- Existing resource ownership, `requireUser`, `requireAdmin`, and `requireOwnedResource` checks remain authoritative.

The OIDC callback may never set `ail_session` before all required second-factor steps are complete.

## 3. OIDC client profile

Use Authorization Code Flow + PKCE S256 against the one configured AI Income Lab issuer. Use a maintained OIDC client library compatible with the app's Next.js 14 runtime and supported Node environment; dependency/version choice must be verified against package lock, security advisories, framework compatibility and current library documentation before implementation.

Do not implement JWT/JWS/JWK validation from scratch. Prefer a maintained JOSE/OIDC library. Do not add dependencies to `main` during this design milestone.

Required client configuration (proposed server-side names only):
- `OIDC_ISSUER`: exact expected provider issuer.
- `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (or mutually agreed private-key client auth).
- `OIDC_REDIRECT_URI`: exact canonical callback URL.
- `OIDC_POST_LOGOUT_REDIRECT_URI`: exact allowlisted URL only if logout is implemented.
- `OIDC_ENABLED`: default false; disabled must leave local login fully operational.

Secrets must not be `NEXT_PUBLIC_*`, returned to clients, logged, checked into source, or reused across staging/production. Do not infer actual origins from branch preview URLs.

## 4. Login transaction and callback validation

Start:
1. Require `OIDC_ENABLED` and complete valid server configuration; fail closed, but do not affect local login.
2. Generate cryptographically random `state`, `nonce`, and PKCE verifier; derive S256 challenge.
3. Store one-time transaction state server-side (or authenticated encrypted short-lived cookie with robust replay protection) with expiry, expected issuer, callback URI, nonce and verifier.
4. Redirect only to the configured authorization endpoint discovered from the exact issuer metadata.
5. Use a bounded short transaction lifetime (target 5 minutes) and SameSite policy compatible with the callback.

Callback:
1. Reject missing/duplicate/oversized parameters, provider errors, absent or mismatched state, expired/reused state and unexpected issuer.
2. Exchange code only at discovered token endpoint with exact redirect URI, client authentication and PKCE verifier.
3. Validate signature against issuer JWKS; allow only explicitly supported asymmetric algorithms.
4. Validate exact `iss`, `aud` (and `azp` where applicable), `exp`, `iat`, nonce, token type and required claims. Enforce bounded clock skew and token age.
5. Reject unsigned, `none`, symmetric, unknown-`kid`, wrong-issuer or wrong-audience tokens.
6. Require stable non-empty `sub`; never use email as the federated identity key.
7. Consume callback transaction atomically/single-use; do not permit code or state replay.
8. Do not trust unverified email, role, groups, tenant, or arbitrary provider claims.

## 5. Federated identity mapping

Add an additive identity-link model, proposed shape:

```prisma
model FederatedIdentity {
  id                String   @id @default(cuid())
  issuer            String
  subject            String
  userId             String
  user               User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  emailAtLink        String?
  linkedAt           DateTime @default(now())
  lastAuthenticatedAt DateTime?
  disabledAt         DateTime?

  @@unique([issuer, subject])
  @@index([userId])
}
```

This is illustrative design, not a committed schema change. Naming and migration must be reviewed against current schema conventions before implementation.

Rules:
- Unique identity is exact normalized issuer + opaque subject; issuer comparison is exact.
- Never auto-link solely because provider email matches an existing local email. Email can change, collide, be unverified, or be reassigned.
- First link must be an explicit, authenticated account-linking ceremony. Recommended choices: user signs into existing AIAgent account and confirms link, or a controlled admin-approved linking operation with audit. A callback for an unlinked subject must not silently create an ADMIN or claim an existing account.
- If just-in-time provisioning is later enabled, it may create only a new `USER` record after explicit policy/consent, with no privileged role; do not make it the default initial implementation.
- One provider subject maps to one local user. Do not silently reassign links.
- Disabled identity link or disabled local user blocks login.
- Email/name claims update only non-authoritative profile fields under a documented verified-claim policy; they never determine role or ownership.

## 6. Local TOTP enforcement — non-negotiable

Federated login must preserve AIAgent's local second-factor policy:
- If the mapped AIAgent user's `TotpSecret.totpEnabled` is true, successful OIDC token validation is NOT sufficient to create `ail_session`.
- Create a short-lived, single-use pre-auth transaction bound to the mapped local user and OIDC login transaction. Then require the same AIAgent TOTP or one-time recovery-code verification service used by local login.
- Issue the regular AIAgent session only after successful second factor; do not create the session earlier and do not set the cookie early.
- If TOTP is disabled for that mapped user, follow the existing account policy; do not claim the provider supplied MFA. Record truthful authentication method/assurance metadata.
- The existing pre-auth Map is process-local. Before using it in a multi-instance serverless production environment, evaluate durable/shared storage, race-safe consume semantics, TTL, rate limits and deployment concurrency. Do not blindly reuse process-local pre-auth for a new cross-instance flow.

If a future provider sends MFA assurance claims, they must not suppress AIAgent TOTP without an explicit assurance mapping and security review. AI Income Lab's current password-only login is not an MFA assertion.

## 7. Local session and authorization

After identity mapping and any required TOTP:
- Call the existing server-side session creation path for the mapped local `user.id`.
- Store only the existing SHA-256 session token hash and issue the existing `ail_session` cookie with current flags and expiry.
- Keep local session ID, lifecycle and logout/revocation semantics independent of provider tokens.
- Determine `role` and `status` from the local AIAgent User row, never from provider claims.
- Deny `DISABLED` user and disabled FederatedIdentity.
- Every protected route continues to enforce existing user/admin/ownership authorization; SSO does not change these helpers.
- Never pass client-supplied user IDs, role, tenant IDs, or ownership IDs into session creation.

## 8. Logout and provider session

Initial release: local AIAgent logout revokes the AIAgent session and clears `ail_session`. It does not claim to terminate the AI Income Lab provider session or other relying-party sessions.

Provider logout/back-channel logout is deferred unless a full signed logout-token contract is implemented. Do not clear the provider cookie from another origin or pretend local cookie deletion provides global logout. Explain local vs provider logout in UI.

## 9. Error handling and security logging

- Generic user-facing failures; no account enumeration or provider detail leakage.
- Rate-limit start/callback and TOTP verification.
- Bound request size, parameter length, transaction count and TTL; deny duplicate parameters.
- Validate returnTo against same-origin relative paths; prevent open redirects.
- CSRF protection, state/nonce validation, secure cookies and no-store response headers.
- Never log authorization codes, raw tokens, PKCE verifiers, client secrets, TOTP secrets/codes/recovery codes, full ID tokens or complete claim payloads.
- Audit safe event category, issuer ID, hashed/opaque subject reference, local user ID where policy allows, outcome and correlation ID.
- Do not weaken current local login rate limits, password verification, TOTP checks, session checks or authorization.

## 10. Dependency / framework constraints

Current repo is Next.js 14.2.5, React 18.3.1, Prisma 5.22.0. Any OIDC/JOSE library choice must be version-pinned and tested on the supported Node runtime. Verify package-lock consistency, CVEs, ESM/CJS compatibility, Edge vs Node runtime requirements, and server-only import boundaries. Authentication handlers must execute in Node runtime if required by the chosen crypto/database client. Never move secrets or JOSE validation into client components.

## 11. Testing acceptance matrix

Unit/protocol:
- State missing, wrong, expired, replayed.
- Nonce missing/mismatch.
- PKCE verifier wrong, missing, wrong method.
- Code expired, reused, wrong client, wrong redirect URI, wrong issuer.
- Invalid signature, `alg=none`, disallowed algorithm, unknown `kid`, wrong issuer/audience/azp, expired token, future iat and clock skew boundary.
- Missing/empty subject.
- Email collision, changed email, unverified email and attempt to link to another user must not auto-link.
- Duplicate subject, disabled identity link and disabled user denied.

TOTP/session/authorization:
- TOTP-enabled user gets no `ail_session` before a valid TOTP/recovery code.
- Wrong/expired/reused TOTP/pre-auth attempt produces no session.
- Recovery code is one-time.
- TOTP-disabled user follows existing policy without false MFA claim.
- SSO USER cannot become ADMIN from provider claims.
- Existing local ADMIN remains governed by local role and existing policy.
- Cross-user resource access continues to return the existing masked denial.
- Session hash only in DB; HttpOnly/Secure/SameSite flags unchanged.
- Local logout revokes only AIAgent session and is not described as global logout.
- Existing local email/password and TOTP regression suite remains passing.

Integration:
- Use an isolated test issuer/key pair and disposable database.
- Never use production issuer/client credentials, production signing keys or live user rows in tests.
- CI should run typecheck, lint, unit tests, DB-backed integration tests where configured, build, and dependency audit.

## 12. Rollout and rollback

- Default `OIDC_ENABLED=false`; no impact on existing local login.
- Use separate staging issuer/client/key and exact staging callback.
- Verify tests with negative security cases before UI enablement.
- Enable a single test account and explicit link.
- Expand only after security review and operator approval.
- Rollback by disabling OIDC, revoking outstanding local sessions created from federated login if tracked by provenance, and removing identity links only through a reviewed retention/recovery procedure. Existing local credentials remain usable.

## 13. Open decisions before implementation

1. Canonical provider and client production/staging origins.
2. Account-link ceremony: existing signed-in AIAgent account confirmation vs admin-approved mapping.
3. Whether JIT USER provisioning is excluded entirely for release one (recommended: excluded).
4. Shared/durable storage strategy for federated TOTP pre-auth and OIDC transaction state in multi-instance deployment.
5. Token lifetime, session provenance/revocation mapping, and local-vs-global logout expectations.
6. Approved OIDC client library and supported Node runtime.
7. Handling of AIAgent's existing ADMIN account(s) and explicit allowlist, without importing roles from provider.

No runtime implementation, schema change, dependency installation, test execution, production credential change or deployment is part of this design milestone.
