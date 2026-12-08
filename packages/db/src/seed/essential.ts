import { CLASSIFICATIONS, DATA_ENDPOINTS, DOMAINS, PRODUCTS, RESOURCES } from '@apihub/contracts';
import { writeAudit } from '../audit.js';
import type { DbClient, PrismaClient } from '../client.js';
import { newId } from '../ids.js';

/** Versi kebijakan akses R0; dokumen kebijakan resmi menyusul (Rencana §9). */
export const R0_POLICY_VERSION = {
  code: 'KP-R0-2026',
  documentRef: 'Kebijakan akses API HUB R0 (draf, menunggu pengesahan)',
  effectiveAt: new Date('2026-01-01T00:00:00.000Z'),
} as const;

/** Induk seluruh unit organisasi. Struktur unit resmi dimuat setelah daftarnya disahkan. */
export const INSTITUTION = { code: 'POLMAN', name: 'Politeknik Manufaktur Bandung' } as const;

const SEED_ACTOR = 'seed-essential';

/**
 * Katalog sebagai kode (`@apihub/contracts`) ke PostgreSQL. Idempoten: baris yang ada
 * diperbarui, tidak ada yang dihapus (SDD §6.4).
 */
export async function seedCatalog(tx: DbClient): Promise<void> {
  for (const classification of CLASSIFICATIONS) {
    await tx.dataClassification.upsert({
      where: { code: classification.code },
      create: { code: classification.code, name: classification.name, rank: classification.rank },
      update: { name: classification.name, rank: classification.rank },
    });
  }

  const domainIds = new Map<string, string>();
  for (const domain of DOMAINS) {
    const row = await tx.apiDomain.upsert({
      where: { code: domain.code },
      create: { id: newId(), code: domain.code, name: domain.name },
      update: { name: domain.name },
      select: { id: true },
    });
    domainIds.set(domain.code, row.id);
  }

  const productIds = new Map<string, string>();
  const versionIds = new Map<string, string>();
  const scopeIds = new Map<string, string>();
  for (const product of PRODUCTS) {
    const domainId = domainIds.get(product.domain);
    if (!domainId)
      throw new Error(`Domain ${product.domain} untuk produk ${product.code} tidak ada.`);
    const row = await tx.apiProduct.upsert({
      where: { code: product.code },
      create: {
        id: newId(),
        domainId,
        code: product.code,
        name: product.name,
        classificationCode: product.classification,
        lifecycleStatus: product.lifecycleStatus,
      },
      update: {
        domainId,
        name: product.name,
        classificationCode: product.classification,
        lifecycleStatus: product.lifecycleStatus,
      },
      select: { id: true },
    });
    productIds.set(product.code, row.id);
    const versionStatus = product.lifecycleStatus === 'published' ? 'published' : 'draft';
    for (const version of product.versions) {
      const versionRow = await tx.apiVersion.upsert({
        where: { productId_version: { productId: row.id, version: version.version } },
        create: {
          id: newId(),
          productId: row.id,
          version: version.version,
          openapiPath: version.openapiPath,
          status: versionStatus,
        },
        update: { openapiPath: version.openapiPath, status: versionStatus },
        select: { id: true },
      });
      versionIds.set(`${product.code}:${version.version}`, versionRow.id);
    }
    for (const scope of product.scopes) {
      const scopeRow = await tx.apiScope.upsert({
        where: { code: scope.code },
        create: { id: newId(), productId: row.id, code: scope.code, riskLevel: scope.riskLevel },
        update: { productId: row.id, riskLevel: scope.riskLevel },
        select: { id: true },
      });
      scopeIds.set(scope.code, scopeRow.id);
    }
  }

  const resourceIds = new Map<string, string>();
  for (const resource of RESOURCES) {
    const productId = productIds.get(resource.product);
    if (!productId)
      throw new Error(`Produk ${resource.product} untuk resource ${resource.code} tidak ada.`);
    const row = await tx.apiResource.upsert({
      where: { code: resource.code },
      create: {
        id: newId(),
        productId,
        code: resource.code,
        contractVersion: resource.contractVersion,
      },
      update: { productId, contractVersion: resource.contractVersion },
      select: { id: true },
    });
    resourceIds.set(resource.code, row.id);
    for (const field of resource.fields) {
      await tx.apiField.upsert({
        where: { resourceId_name: { resourceId: row.id, name: field.name } },
        create: {
          id: newId(),
          resourceId: row.id,
          name: field.name,
          dataType: field.dataType,
          classificationCode: field.classification,
          isPersonalData: field.isPersonalData,
          isIdentifier: field.isIdentifier,
        },
        update: {
          dataType: field.dataType,
          classificationCode: field.classification,
          isPersonalData: field.isPersonalData,
          isIdentifier: field.isIdentifier,
        },
      });
    }
    for (const attribute of resource.constraintAttributes) {
      await tx.constraintAttribute.upsert({
        where: { resourceId_attribute: { resourceId: row.id, attribute: attribute.attribute } },
        create: {
          id: newId(),
          resourceId: row.id,
          attribute: attribute.attribute,
          dataType: attribute.dataType,
          operators: [...attribute.operators],
        },
        update: { dataType: attribute.dataType, operators: [...attribute.operators] },
      });
    }
  }

  for (const endpoint of Object.values(DATA_ENDPOINTS)) {
    const versionId = versionIds.get(`${endpoint.product}:${endpoint.version}`);
    const resourceId = resourceIds.get(endpoint.resource);
    if (!versionId || !resourceId) {
      throw new Error(`Versi atau resource untuk endpoint ${endpoint.operationId} tidak ada.`);
    }
    const row = await tx.apiEndpoint.upsert({
      where: { operationId: endpoint.operationId },
      create: {
        id: newId(),
        versionId,
        resourceId,
        method: endpoint.method,
        pathTemplate: endpoint.path,
        operationId: endpoint.operationId,
        maxPageSize: endpoint.maxPageSize,
      },
      update: {
        versionId,
        resourceId,
        method: endpoint.method,
        pathTemplate: endpoint.path,
        maxPageSize: endpoint.maxPageSize,
      },
      select: { id: true },
    });
    for (const scopeCode of endpoint.requiredScopes) {
      const scopeId = scopeIds.get(scopeCode);
      if (!scopeId)
        throw new Error(`Scope ${scopeCode} untuk endpoint ${endpoint.operationId} tidak ada.`);
      await tx.endpointScope.upsert({
        where: { endpointId_scopeId: { endpointId: row.id, scopeId } },
        create: { endpointId: row.id, scopeId },
        update: {},
      });
    }
  }
}

export interface EssentialSeedOptions {
  readonly adminEmail: string;
  readonly adminDisplayName?: string;
}

export interface EssentialSeedResult {
  readonly adminUserId: string;
  readonly adminCreated: boolean;
  readonly adminRoleGranted: boolean;
  readonly adminActive: boolean;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Seed esensial (SDD §13.2), aman dijalankan berulang di semua mode: klasifikasi, domain,
 * katalog, versi kebijakan R0, organisasi induk, dan satu `platform_admin` dari `ADMIN_EMAIL`.
 * Akun Keycloak admin dibuat lewat impor realm; seed ini hanya mencatat pengguna dan perannya.
 */
export async function seedEssential(
  prisma: PrismaClient,
  options: EssentialSeedOptions,
): Promise<EssentialSeedResult> {
  const adminEmail = options.adminEmail.trim().toLowerCase();
  if (adminEmail.length > 255 || !EMAIL_PATTERN.test(adminEmail)) {
    throw new Error('ADMIN_EMAIL bukan alamat surel yang valid.');
  }
  return prisma.$transaction(
    async (tx) => {
      await seedCatalog(tx);
      await tx.policyVersion.upsert({
        where: { code: R0_POLICY_VERSION.code },
        create: {
          id: newId(),
          code: R0_POLICY_VERSION.code,
          documentRef: R0_POLICY_VERSION.documentRef,
          effectiveAt: R0_POLICY_VERSION.effectiveAt,
        },
        update: {},
      });
      const institution = await tx.organization.upsert({
        where: { code: INSTITUTION.code },
        create: {
          id: newId(),
          code: INSTITUTION.code,
          name: INSTITUTION.name,
          orgType: 'institution',
        },
        update: {},
        select: { id: true },
      });

      let admin = await tx.user.findUnique({
        where: { email: adminEmail },
        select: { id: true, status: true },
      });
      const adminCreated = !admin;
      if (!admin) {
        admin = await tx.user.create({
          data: {
            id: newId(),
            email: adminEmail,
            displayName: options.adminDisplayName?.trim().slice(0, 160) || 'Administrator API HUB',
            organizationId: institution.id,
          },
          select: { id: true, status: true },
        });
        await writeAudit(tx, {
          actorType: 'system',
          actorId: SEED_ACTOR,
          action: 'user.created',
          targetType: 'user',
          targetId: admin.id,
          outcome: 'success',
        });
      }
      const existingRole = await tx.userRole.findFirst({
        where: { userId: admin.id, role: 'platform_admin', scopeType: 'global' },
        select: { id: true },
      });
      if (!existingRole) {
        await tx.userRole.create({
          data: { id: newId(), userId: admin.id, role: 'platform_admin' },
        });
        await writeAudit(tx, {
          actorType: 'system',
          actorId: SEED_ACTOR,
          action: 'user.role_granted',
          targetType: 'user',
          targetId: admin.id,
          outcome: 'success',
          metadata: { role: 'platform_admin', scope_type: 'global' },
        });
      }
      return {
        adminUserId: admin.id,
        adminCreated,
        adminRoleGranted: !existingRole,
        adminActive: admin.status === 'active',
      };
    },
    { timeout: 60_000 },
  );
}
