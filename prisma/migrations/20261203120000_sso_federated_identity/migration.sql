-- Additive SSO-1B client persistence. Existing local auth and TOTP tables remain unchanged.
CREATE TABLE "FederatedIdentity" (
 "id" TEXT NOT NULL, "issuer" TEXT NOT NULL, "subject" TEXT NOT NULL, "userId" TEXT NOT NULL,
 "emailAtLink" TEXT, "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "lastAuthenticatedAt" TIMESTAMP(3), "disabledAt" TIMESTAMP(3),
 CONSTRAINT "FederatedIdentity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FederatedIdentity_issuer_subject_key" ON "FederatedIdentity"("issuer","subject");
CREATE INDEX "FederatedIdentity_userId_idx" ON "FederatedIdentity"("userId");
ALTER TABLE "FederatedIdentity" ADD CONSTRAINT "FederatedIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OidcLoginTransaction" (
 "id" TEXT NOT NULL, "stateHash" TEXT NOT NULL, "nonceHash" TEXT NOT NULL,
 "pkceVerifierCiphertext" TEXT NOT NULL, "issuer" TEXT NOT NULL, "redirectUri" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "OidcLoginTransaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OidcLoginTransaction_stateHash_key" ON "OidcLoginTransaction"("stateHash");
CREATE INDEX "OidcLoginTransaction_expiresAt_idx" ON "OidcLoginTransaction"("expiresAt");

CREATE TABLE "FederatedPreAuth" (
 "id" TEXT NOT NULL, "tokenHash" TEXT NOT NULL, "userId" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL, "consumedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "FederatedPreAuth_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FederatedPreAuth_tokenHash_key" ON "FederatedPreAuth"("tokenHash");
CREATE INDEX "FederatedPreAuth_userId_expiresAt_idx" ON "FederatedPreAuth"("userId","expiresAt");
ALTER TABLE "FederatedPreAuth" ADD CONSTRAINT "FederatedPreAuth_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
