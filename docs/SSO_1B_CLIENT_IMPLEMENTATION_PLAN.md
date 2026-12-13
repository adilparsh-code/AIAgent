# SSO-1B — AIAgent Client Implementation Plan

Status: implementation branch opened; runtime federation remains disabled and no login code is modified in this plan.

Branch: `feat/sso-1b-client-foundation`
Provider repository: `adilparsh-code/ai-income-lab`
Provider design PR: #40 (draft, CI green; not reviewed/merged)
Client design PR: #29 (draft, CI green; not reviewed/merged)

## Verified baseline
- Next.js 14.2.5, React 18.3.1, Prisma 5.22.0, Vitest 2.0.5.
- `User` model carries local role/status; provider claims cannot grant ADMIN.
- `Session` stores SHA-256 token hashes; session issuance uses `createSession(userId)` and `setSessionCookie`.
- `TotpSecret.totpEnabled` represents the local second-factor policy.
- `verifySecondFactorForLogin` already validates TOTP and atomically consumes recovery codes.
- Current `src/lib/server/preauth.ts` stores pre-auth in a process-local Map. This is unsuitable for cross-instance federation and MUST NOT be reused for federated login.

## Client-side non-negotiable invariants
1. `OIDC_ENABLED=false` by default. Missing/invalid config disables only SSO, never local email/password login.
2. Only exact issuer + opaque subject maps an identity. Never match/link by email.
3. Release one: no JIT user provisioning.
4. Linking requires an existing authenticated AIAgent user and an explicit confirmation/reauth ceremony. No provider email, role, tenant or group claim may link or elevate access.
5. After OIDC callback, reload the local user and linked identity from the database; deny disabled user/link.
6. If local TOTP is enabled, do not call `createSession` or set `ail_session` before successful `verifySecondFactorForLogin`.
7. Use a durable, hashed, expiring, single-use OIDC transaction and federated pre-auth challenge. Never process-local Maps.
8. Session role, user id, tenant scope and resource ownership come only from local AIAgent database and existing authZ helpers.
9. Local logout remains local. Do not claim cross-app/global logout.

## Implementation order
- Verify and pin a maintained OIDC/JOSE client dependency against Next 14, Node runtime, lockfile and vulnerability advisories. No hand-written JWT/JWS/JWK validation.
- Add additive Prisma schema + reviewed migration for FederatedIdentity (unique issuer+subject), OIDC transaction and federated pre-auth challenge. Keep values/codes/verifiers hashed or encrypted as appropriate; do not store raw authorization codes/tokens.
- Add server-only configuration parser/validator, exact callback and issuer validation, state/nonce/PKCE S256, bounded TTL and default-off feature flag.
- Add start/callback handlers using exact discovery metadata and strict token validation (signature/alg/kid/iss/aud/azp/exp/iat/nonce/sub).
- Add explicit account-link path. Unknown subject returns safe unlinked-account response; no automatic account creation.
- Add TOTP completion endpoint that consumes the durable pre-auth challenge, delegates factor verification to the existing service, and only then creates the existing local session.
- Add tests for provider errors, missing/duplicate/oversized params, state/nonce mismatch, PKCE errors, replay, key/issuer/audience errors, empty subject, email collision, disabled link/user, TOTP-before-session, recovery-code replay, USER/ADMIN separation, cross-tenant ownership and local-login regression.

## Blocking inputs — do not guess
- AIAgent canonical production and staging HTTPS origins.
- AI Income Lab canonical production and staging HTTPS origins (must match provider's exact issuer).
- Agreed confidential client authentication method and secret custody.
- Durable/shared transactional storage confirmation for multi-instance deployments.
- Explicit account-link UX and operator consent policy.

## Out of scope
No change to local login, local TOTP, existing session cookie semantics, role/tenant authorization, production env, secrets, live DB, or deployment. No PR merge and no enablement until security review and operator approval.


## Security dependency remediation — Dec 10, 2026

- Next.js 14.2.5 is below the patched 14.x release 14.2.35 for the December 2025 React Server Components follow-up. The 14.x line is no longer receiving security fixes; release-one remediation must move to a supported line rather than stop at 14.2.35.
- Prepared a compatibility-gated move to Next.js 15.5.29 and matching eslint-config-next 15.5.29. This is a package manifest target only until an npm-generated lockfile and full CI confirm compatibility.
- Do not manually edit package-lock integrity or resolved tarball fields. An exact npm-generated lockfile is required.
- Dependency audit workflow collects production/full npm audit JSON as workflow artifacts. It does not yet establish that all findings are fixed; CI artifact and per-advisory analysis are required.
- SSO remains default-off. No callback or provider protocol enablement in this phase.
