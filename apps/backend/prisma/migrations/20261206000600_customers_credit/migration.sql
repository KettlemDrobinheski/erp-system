BEGIN;

-- CreateEnum
CREATE TYPE "CustomerPerson" AS ENUM ('INDIVIDUAL', 'COMPANY');

-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CustomerAddressType" AS ENUM ('RESIDENTIAL', 'COMMERCIAL', 'DELIVERY', 'BILLING', 'OTHER');

-- CreateEnum
CREATE TYPE "CustomerContactType" AS ENUM ('PHONE', 'WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "CustomerCreditState" AS ENUM ('NOT_AUTHORIZED', 'PENDING_APPROVAL', 'AUTHORIZED', 'REJECTED', 'BLOCKED');

-- CreateEnum
CREATE TYPE "CustomerDueMode" AS ENUM ('DAYS', 'FIXED_DAY');

-- CreateEnum
CREATE TYPE "CustomerIdentityMethod" AS ENUM ('IN_PERSON', 'VERIFIED_CHANNEL');

-- CreateEnum
CREATE TYPE "CustomerEvidence" AS ENUM ('SIGNED_AUTHORIZATION', 'IN_PERSON_WITNESSED', 'VERIFIED_CHANNEL');

-- CreateEnum
CREATE TYPE "CustomerImportStatus" AS ENUM ('PENDING', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "CustomerBudgetPurpose" AS ENUM ('PIN', 'SEARCH');

-- CreateEnum
CREATE TYPE "CustomerEvidencePurpose" AS ENUM ('PIN_HOLDER', 'PIN_BUYER', 'BUYER_ADD');

-- CreateTable
CREATE TABLE "Customer" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "person" "CustomerPerson" NOT NULL,
    "status" "CustomerStatus" NOT NULL DEFAULT 'ACTIVE',
    "securityRevision" INTEGER NOT NULL DEFAULT 0,
    "name" VARCHAR(160) NOT NULL,
    "alternateName" VARCHAR(160),
    "document" VARCHAR(14),
    "birthDate" DATE,
    "stateRegistration" VARCHAR(32),
    "commercialContact" VARCHAR(120),
    "phone" VARCHAR(20),
    "whatsapp" VARCHAR(20),
    "email" VARCHAR(254),
    "notes" VARCHAR(500),
    "origin" VARCHAR(32) NOT NULL,
    "purpose" VARCHAR(120),
    "marketingAllowed" BOOLEAN NOT NULL DEFAULT false,
    "marketingChangedAt" TIMESTAMPTZ(3),
    "classificationId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "CustomerClassification" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CustomerClassification_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "CustomerAddress" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "postalCode" VARCHAR(16),
    "street" VARCHAR(160) NOT NULL,
    "number" VARCHAR(24) NOT NULL,
    "complement" VARCHAR(100),
    "neighborhood" VARCHAR(100),
    "city" VARCHAR(100) NOT NULL,
    "state" VARCHAR(80) NOT NULL,
    "country" CHAR(2) NOT NULL,
    "type" "CustomerAddressType" NOT NULL,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("companyId","customerId","id")
);

-- CreateTable
CREATE TABLE "CustomerContact" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "type" "CustomerContactType" NOT NULL,
    "value" VARCHAR(254) NOT NULL,
    "label" VARCHAR(80),
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CustomerContact_pkey" PRIMARY KEY ("companyId","customerId","id")
);

-- CreateTable
CREATE TABLE "CustomerCreditPolicy" (
    "companyId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "suggestedLimit" DECIMAL(16,2) NOT NULL DEFAULT 500,
    "termDays" INTEGER NOT NULL DEFAULT 30,
    "dueMode" "CustomerDueMode" NOT NULL DEFAULT 'DAYS',
    "dueDay" INTEGER,
    "blockOverdue" BOOLEAN NOT NULL DEFAULT true,
    "allowExceptional" BOOLEAN NOT NULL DEFAULT false,
    "requireManager" BOOLEAN NOT NULL DEFAULT true,
    "allowBuyers" BOOLEAN NOT NULL DEFAULT false,
    "requireIdentity" BOOLEAN NOT NULL DEFAULT true,
    "allowPartial" BOOLEAN NOT NULL DEFAULT false,
    "separateApproval" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "CustomerCreditPolicy_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "CustomerCreditAuthority" (
    "companyId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "maxLimit" DECIMAL(16,2) NOT NULL,

    CONSTRAINT "CustomerCreditAuthority_pkey" PRIMARY KEY ("companyId","roleId")
);

-- CreateTable
CREATE TABLE "CustomerCreditProfile" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "state" "CustomerCreditState" NOT NULL DEFAULT 'NOT_AUTHORIZED',
    "authorizedLimit" DECIMAL(16,2),
    "termDays" INTEGER,
    "dueDay" INTEGER,
    "identityMethod" "CustomerIdentityMethod",
    "identityReference" VARCHAR(64),
    "approvalPolicyRevision" INTEGER,
    "requestedById" UUID,
    "requestedAt" TIMESTAMPTZ(3),
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionReason" VARCHAR(250),
    "blockedById" UUID,
    "blockedAt" TIMESTAMPTZ(3),
    "blockedReason" VARCHAR(250),
    "updatedById" UUID NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerCreditProfile_pkey" PRIMARY KEY ("companyId","customerId")
);

-- CreateTable
CREATE TABLE "CustomerAuthorizedBuyer" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "document" CHAR(11) NOT NULL,
    "birthDate" DATE NOT NULL,
    "contact" VARCHAR(20),
    "relationship" VARCHAR(80),
    "evidence" "CustomerEvidence" NOT NULL,
    "evidenceReference" VARCHAR(64) NOT NULL,
    "individualLimit" DECIMAL(16,2),
    "expiresAt" TIMESTAMPTZ(3),
    "authorizedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "registeredById" UUID NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "revokedById" UUID,
    "revokedReason" VARCHAR(250),

    CONSTRAINT "CustomerAuthorizedBuyer_pkey" PRIMARY KEY ("companyId","customerId","id")
);

-- CreateTable
CREATE TABLE "CustomerPin" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "hash" VARCHAR(255) NOT NULL,
    "peppered" BOOLEAN NOT NULL DEFAULT false,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerPin_pkey" PRIMARY KEY ("companyId","customerId")
);

-- CreateTable
CREATE TABLE "CustomerBuyerPin" (
    "companyId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "buyerId" UUID NOT NULL,
    "hash" VARCHAR(255) NOT NULL,
    "peppered" BOOLEAN NOT NULL DEFAULT false,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerBuyerPin_pkey" PRIMARY KEY ("companyId","customerId","buyerId")
);

-- CreateTable
CREATE TABLE "CustomerPinBudget" (
    "companyId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "purpose" "CustomerBudgetPurpose" NOT NULL,
    "window" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL,

    CONSTRAINT "CustomerPinBudget_pkey" PRIMARY KEY ("companyId","actorId","purpose")
);

-- CreateTable
CREATE TABLE "CustomerImportBatch" (
    "companyId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "digest" CHAR(64) NOT NULL,
    "status" "CustomerImportStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CustomerImportBatch_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "CustomerEvidenceApproval" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "buyerId" UUID,
    "operatorId" UUID NOT NULL,
    "issuerId" UUID NOT NULL,
    "purpose" "CustomerEvidencePurpose" NOT NULL,
    "evidenceReference" VARCHAR(64) NOT NULL,
    "payloadDigest" CHAR(64),
    "holderRevision" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),

    CONSTRAINT "CustomerEvidenceApproval_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateIndex
CREATE INDEX "Customer_companyId_status_person_number_idx" ON "Customer"("companyId", "status", "person", "number");

-- CreateIndex
CREATE INDEX "Customer_companyId_classificationId_idx" ON "Customer"("companyId", "classificationId");

-- CreateIndex
CREATE INDEX "Customer_companyId_phone_idx" ON "Customer"("companyId", "phone");

-- CreateIndex
CREATE INDEX "Customer_companyId_whatsapp_idx" ON "Customer"("companyId", "whatsapp");

-- CreateIndex
CREATE INDEX "Customer_companyId_name_idx" ON "Customer"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_companyId_number_key" ON "Customer"("companyId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Customer_companyId_document_key" ON "Customer"("companyId", "document");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerClassification_companyId_key_key" ON "CustomerClassification"("companyId", "key");

-- CreateIndex
CREATE INDEX "CustomerContact_companyId_type_value_idx" ON "CustomerContact"("companyId", "type", "value");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerContact_companyId_customerId_type_value_key" ON "CustomerContact"("companyId", "customerId", "type", "value");

-- CreateIndex
CREATE INDEX "CustomerCreditProfile_companyId_state_customerId_idx" ON "CustomerCreditProfile"("companyId", "state", "customerId");

-- CreateIndex
CREATE INDEX "CustomerAuthorizedBuyer_companyId_customerId_expiresAt_idx" ON "CustomerAuthorizedBuyer"("companyId", "customerId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerImportBatch_companyId_branchId_actorId_digest_key" ON "CustomerImportBatch"("companyId", "branchId", "actorId", "digest");

-- CreateIndex
CREATE INDEX "CustomerEvidenceApproval_companyId_customerId_expiresAt_idx" ON "CustomerEvidenceApproval"("companyId", "customerId", "expiresAt");

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_companyId_classificationId_fkey" FOREIGN KEY ("companyId", "classificationId") REFERENCES "CustomerClassification"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerClassification" ADD CONSTRAINT "CustomerClassification_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerContact" ADD CONSTRAINT "CustomerContact_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditPolicy" ADD CONSTRAINT "CustomerCreditPolicy_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditAuthority" ADD CONSTRAINT "CustomerCreditAuthority_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CustomerCreditPolicy"("companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditAuthority" ADD CONSTRAINT "CustomerCreditAuthority_companyId_roleId_fkey" FOREIGN KEY ("companyId", "roleId") REFERENCES "Role"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CustomerCreditPolicy"("companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_blockedById_fkey" FOREIGN KEY ("blockedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAuthorizedBuyer" ADD CONSTRAINT "CustomerAuthorizedBuyer_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAuthorizedBuyer" ADD CONSTRAINT "CustomerAuthorizedBuyer_registeredById_fkey" FOREIGN KEY ("registeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAuthorizedBuyer" ADD CONSTRAINT "CustomerAuthorizedBuyer_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPin" ADD CONSTRAINT "CustomerPin_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerBuyerPin" ADD CONSTRAINT "CustomerBuyerPin_companyId_customerId_buyerId_fkey" FOREIGN KEY ("companyId", "customerId", "buyerId") REFERENCES "CustomerAuthorizedBuyer"("companyId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPinBudget" ADD CONSTRAINT "CustomerPinBudget_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPinBudget" ADD CONSTRAINT "CustomerPinBudget_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerImportBatch" ADD CONSTRAINT "CustomerImportBatch_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerImportBatch" ADD CONSTRAINT "CustomerImportBatch_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_companyId_customerId_fkey" FOREIGN KEY ("companyId", "customerId") REFERENCES "Customer"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_companyId_customerId_buyerId_fkey" FOREIGN KEY ("companyId", "customerId", "buyerId") REFERENCES "CustomerAuthorizedBuyer"("companyId", "customerId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Customer" ADD CONSTRAINT "Customer_identity_shape"
  CHECK ("number" > 0 AND "securityRevision" >= 0 AND ("document" IS NULL OR
    ("person" = 'INDIVIDUAL' AND "document" ~ '^[0-9]{11}$') OR
    ("person" = 'COMPANY' AND "document" ~ '^[A-Z0-9]{12}[0-9]{2}$'))
    AND ("person" = 'COMPANY' OR ("stateRegistration" IS NULL AND "commercialContact" IS NULL))
    AND ("person" = 'INDIVIDUAL' OR "birthDate" IS NULL));
ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_primary_active"
  CHECK (NOT "primary" OR "active");
CREATE UNIQUE INDEX "CustomerAddress_one_primary"
  ON "CustomerAddress" ("companyId", "customerId") WHERE "primary";
ALTER TABLE "CustomerCreditPolicy" ADD CONSTRAINT "CustomerCreditPolicy_terms"
  CHECK ("termDays" BETWEEN 1 AND 365 AND "suggestedLimit" >= 0 AND "suggestedLimit" <> 'NaN'::numeric
    AND "revision" > 0 AND (("dueMode" = 'DAYS' AND "dueDay" IS NULL)
    OR ("dueMode" = 'FIXED_DAY' AND "dueDay" IS NOT NULL AND "dueDay" BETWEEN 1 AND 31)));
ALTER TABLE "CustomerCreditAuthority" ADD CONSTRAINT "CustomerCreditAuthority_positive"
  CHECK ("maxLimit" >= 0 AND "maxLimit" <> 'NaN'::numeric);
ALTER TABLE "CustomerCreditProfile" ADD CONSTRAINT "CustomerCreditProfile_integrity"
  CHECK ((("state" IN ('AUTHORIZED', 'BLOCKED')) = ("authorizedLimit" IS NOT NULL))
    AND ("authorizedLimit" IS NULL OR ("authorizedLimit" > 0 AND "authorizedLimit" <> 'NaN'::numeric
      AND "termDays" IS NOT NULL AND "decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL))
    AND ("termDays" IS NULL OR "termDays" BETWEEN 1 AND 365)
    AND ("dueDay" IS NULL OR "dueDay" BETWEEN 1 AND 31)
    AND (("identityMethod" IS NULL) = ("identityReference" IS NULL))
    AND (("state" = 'BLOCKED') = ("blockedAt" IS NOT NULL AND "blockedById" IS NOT NULL AND "blockedReason" IS NOT NULL))
    AND ("state" <> 'PENDING_APPROVAL' OR ("requestedAt" IS NOT NULL AND "requestedById" IS NOT NULL)));
ALTER TABLE "CustomerAuthorizedBuyer" ADD CONSTRAINT "CustomerAuthorizedBuyer_integrity"
  CHECK ("document" ~ '^[0-9]{11}$' AND ("expiresAt" IS NULL OR "expiresAt" > "authorizedAt")
    AND ("individualLimit" IS NULL OR ("individualLimit" > 0 AND "individualLimit" <> 'NaN'::numeric))
    AND (("revokedAt" IS NULL) = ("revokedById" IS NULL)) AND (("revokedAt" IS NULL) = ("revokedReason" IS NULL)));
ALTER TABLE "CustomerAuthorizedBuyer" ADD CONSTRAINT "CustomerAuthorizedBuyer_no_overlap"
  EXCLUDE USING gist ("companyId" WITH =, "customerId" WITH =, "document" WITH =,
    tstzrange("authorizedAt", "expiresAt", '[)') WITH &&) WHERE ("revokedAt" IS NULL);
ALTER TABLE "CustomerPin" ADD CONSTRAINT "CustomerPin_hash_explicit"
  CHECK ("hash" LIKE '$argon2id$%' AND "failures" BETWEEN 0 AND 20);
ALTER TABLE "CustomerBuyerPin" ADD CONSTRAINT "CustomerBuyerPin_hash_explicit"
  CHECK ("hash" LIKE '$argon2id$%' AND "failures" BETWEEN 0 AND 20);
ALTER TABLE "CustomerPinBudget" ADD CONSTRAINT "CustomerPinBudget_bounds" CHECK ("attempts" BETWEEN 1 AND 20);
ALTER TABLE "CustomerImportBatch" ADD CONSTRAINT "CustomerImportBatch_confirmed"
  CHECK (("status" = 'CONFIRMED') = ("result" IS NOT NULL));

ALTER TABLE "CustomerEvidenceApproval" ADD CONSTRAINT "CustomerEvidenceApproval_independent"
  CHECK ("operatorId" <> "issuerId" AND "holderRevision" >= 0 AND "expiresAt" > "createdAt"
    AND (("purpose" = 'PIN_BUYER') = ("buyerId" IS NOT NULL))
    AND (("purpose" = 'BUYER_ADD') = ("payloadDigest" IS NOT NULL))
    AND ("usedAt" IS NULL OR "usedAt" >= "createdAt" AND "usedAt" < "expiresAt"));

INSERT INTO "Permission" ("key") VALUES
    ('customers.read'),
    ('customers.personal.read'),
    ('customers.search'),
    ('customers.create'),
    ('customers.quick.create'),
    ('customers.update'),
    ('customers.status.manage'),
    ('customers.addresses.manage'),
    ('customers.contacts.manage'),
    ('customers.classifications.manage'),
    ('customers.credit.status.read'),
    ('customers.credit.read'),
    ('customers.credit.request'),
    ('customers.credit.approve'),
    ('customers.credit.reject'),
    ('customers.credit.limit.update'),
    ('customers.credit.terms.update'),
    ('customers.credit.block'),
    ('customers.credit.unblock'),
    ('customers.credit.revoke'),
    ('customers.credit.policy.manage'),
    ('customers.buyers.manage'),
    ('customers.pin.manage'),
    ('customers.pin.verify'),
    ('customers.pin.revoke'),
    ('customers.import'),
    ('customers.export'),
    ('customers.export.full'),
    ('customers.history.read'),
    ('customers.credit.history.read'),
    ('customers.privacy.manage'),
    ('customers.identity.manage'),
    ('customers.evidence.approve');

COMMIT;
