BEGIN;

-- CreateEnum
CREATE TYPE "RoleKind" AS ENUM ('OWNER', 'MANAGER', 'CASHIER', 'STOCK', 'FINANCE', 'CUSTOM');

-- CreateTable
CREATE TABLE "Company" (
    "id" UUID NOT NULL,
    "legalName" VARCHAR(160) NOT NULL,
    "tradeName" VARCHAR(160) NOT NULL,
    "document" VARCHAR(32) NOT NULL,
    "email" VARCHAR(254),
    "phone" VARCHAR(32),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Branch" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "code" VARCHAR(24) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "address" VARCHAR(300) NOT NULL,
    "email" VARCHAR(254),
    "phone" VARCHAR(32),
    "headquarters" BOOLEAN NOT NULL DEFAULT false,
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Branch_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "phone" VARCHAR(32),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "Role" (
    "companyId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "RoleKind" NOT NULL DEFAULT 'CUSTOM',

    CONSTRAINT "Role_pkey" PRIMARY KEY ("companyId","id")
);

-- CreateTable
CREATE TABLE "Permission" (
    "key" VARCHAR(80) NOT NULL,

    CONSTRAINT "Permission_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "RolePermission" (
    "companyId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "permissionKey" VARCHAR(80) NOT NULL,

    CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("companyId","roleId","permissionKey")
);

-- CreateTable
CREATE TABLE "MemberRole" (
    "companyId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "roleId" UUID NOT NULL,

    CONSTRAINT "MemberRole_pkey" PRIMARY KEY ("companyId","membershipId","roleId")
);

-- CreateTable
CREATE TABLE "MemberBranch" (
    "companyId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "branchId" UUID NOT NULL,

    CONSTRAINT "MemberBranch_pkey" PRIMARY KEY ("companyId","membershipId","branchId")
);

-- CreateTable
CREATE TABLE "PlatformAdmin" (
    "userId" UUID NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PlatformAdmin_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "companyId" UUID,
    "branchId" UUID,
    "action" VARCHAR(80) NOT NULL,
    "entity" VARCHAR(32) NOT NULL,
    "entityId" UUID NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Company_document_key" ON "Company"("document");

-- CreateIndex
CREATE UNIQUE INDEX "Branch_companyId_code_key" ON "Branch"("companyId", "code");

-- CreateIndex
CREATE INDEX "Membership_userId_disabledAt_idx" ON "Membership"("userId", "disabledAt");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_companyId_userId_key" ON "Membership"("companyId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_companyId_name_key" ON "Role"("companyId", "name");

-- CreateIndex
CREATE INDEX "MemberRole_companyId_roleId_idx" ON "MemberRole"("companyId", "roleId");

-- CreateIndex
CREATE INDEX "MemberBranch_companyId_branchId_idx" ON "MemberBranch"("companyId", "branchId");

-- CreateIndex
CREATE INDEX "AuditEvent_companyId_createdAt_idx" ON "AuditEvent"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Role" ADD CONSTRAINT "Role_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_companyId_roleId_fkey" FOREIGN KEY ("companyId", "roleId") REFERENCES "Role"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionKey_fkey" FOREIGN KEY ("permissionKey") REFERENCES "Permission"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberRole" ADD CONSTRAINT "MemberRole_companyId_membershipId_fkey" FOREIGN KEY ("companyId", "membershipId") REFERENCES "Membership"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberRole" ADD CONSTRAINT "MemberRole_companyId_roleId_fkey" FOREIGN KEY ("companyId", "roleId") REFERENCES "Role"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberBranch" ADD CONSTRAINT "MemberBranch_companyId_membershipId_fkey" FOREIGN KEY ("companyId", "membershipId") REFERENCES "Membership"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemberBranch" ADD CONSTRAINT "MemberBranch_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformAdmin" ADD CONSTRAINT "PlatformAdmin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_companyId_branchId_fkey" FOREIGN KEY ("companyId", "branchId") REFERENCES "Branch"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restrições adicionais que envolvem condições ou regras de domínio.
CREATE UNIQUE INDEX "Branch_one_headquarters_per_company"
    ON "Branch" ("companyId") WHERE "headquarters";
CREATE UNIQUE INDEX "Role_one_standard_kind_per_company"
    ON "Role" ("companyId", "kind") WHERE "kind" <> 'CUSTOM';

ALTER TABLE "Company" ADD CONSTRAINT "Company_document_normalized"
    CHECK ("document" ~ '^[A-Z0-9]{8,32}$');
ALTER TABLE "Branch" ADD CONSTRAINT "Branch_code_normalized"
    CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]{0,23}$');
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_branch_requires_company"
    CHECK ("branchId" IS NULL OR "companyId" IS NOT NULL);

CREATE FUNCTION "reject_audit_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit events are append-only' USING ERRCODE = '42501';
END
$$;

CREATE TRIGGER "AuditEvent_append_only"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "AuditEvent"
    FOR EACH STATEMENT EXECUTE FUNCTION "reject_audit_change"();

INSERT INTO "Permission" ("key") VALUES
    ('companies.read'),
    ('companies.update'),
    ('companies.deactivate'),
    ('branches.read'),
    ('branches.create'),
    ('branches.update'),
    ('branches.deactivate'),
    ('employees.read'),
    ('employees.create'),
    ('employees.update'),
    ('employees.deactivate'),
    ('employees.assign_role'),
    ('employees.salary.read'),
    ('employees.salary.update'),
    ('roles.read'),
    ('roles.manage'),
    ('permissions.read'),
    ('permissions.assign'),
    ('products.read'),
    ('products.create'),
    ('products.update'),
    ('inventory.read'),
    ('inventory.manage'),
    ('sales.create'),
    ('sales.read'),
    ('finance.read'),
    ('finance.manage'),
    ('reports.read'),
    ('reports.export'),
    ('cash.open'),
    ('cash.close'),
    ('cash.withdrawal'),
    ('cash.supply'),
    ('cash.closing.read_own'),
    ('cash.closing.read_all'),
    ('cash.closing.print'),
    ('cash.closing.reprint'),
    ('cash.closing.review'),
    ('cash.closing.approve'),
    ('cash.closing.export'),
    ('cash.closing.reopen'),
    ('cash.reconciliation');

COMMIT;
