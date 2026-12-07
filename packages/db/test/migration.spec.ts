import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPrismaClient, type PrismaClient } from '../src/client.js';
import { verifyAuditChain, writeAudit } from '../src/audit.js';
import {
  adminQuery,
  createTestDatabase,
  integrationEnabled,
  runPrisma,
  type ServiceRole,
  type TestDatabase,
} from './support/environment.js';

const MIGRATION = '20261208000000_init';

async function queryAs(
  database: TestDatabase,
  role: ServiceRole,
  sql: string,
): Promise<pg.QueryResult> {
  const client = new pg.Client({ connectionString: database.urlFor(role) });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

describe.skipIf(!integrationEnabled)('migrasi dan SQL kustom (spike RT-05)', () => {
  let database: TestDatabase;
  let mgmt: PrismaClient;

  beforeAll(async () => {
    database = await createTestDatabase();
    mgmt = createPrismaClient({
      connectionString: database.urlFor('apihub_mgmt'),
      maxConnections: 8,
    });
  });

  afterAll(async () => {
    await mgmt?.$disconnect();
    await database?.drop();
  });

  it('skema hasil migrasi sama dengan schema.prisma (tanpa drift)', () => {
    const diff = runPrisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      database.urlFor('apihub_owner'),
    );
    expect(diff.status, diff.output).toBe(0);
  });

  it('down.sql lalu migrate deploy ulang menghasilkan skema yang sama', () => {
    const ownerUrl = database.urlFor('apihub_owner');
    const down = runPrisma(
      ['db', 'execute', '--file', `prisma/migrations/${MIGRATION}/down.sql`],
      ownerUrl,
    );
    expect(down.status, down.output).toBe(0);
    const reapplied = runPrisma(['migrate', 'deploy'], ownerUrl);
    expect(reapplied.status, reapplied.output).toBe(0);
    const diff = runPrisma(
      [
        'migrate',
        'diff',
        '--from-config-datasource',
        '--to-schema',
        'prisma/schema.prisma',
        '--exit-code',
      ],
      ownerUrl,
    );
    expect(diff.status, diff.output).toBe(0);
  });

  it('rantai hash audit utuh walau ditulis paralel oleh beberapa transaksi', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        mgmt.$transaction(async (tx) => {
          await writeAudit(tx, {
            actorType: 'system',
            actorId: 'rt-05',
            action: 'audit.test',
            outcome: 'success',
            targetType: 'test',
            targetId: String(index),
            sourceIp: index % 2 === 0 ? '10.1.2.3' : 'bukan-ip',
            metadata: { index, note: null },
          });
        }),
      ),
    );
    const verification = await verifyAuditChain(mgmt, 5);
    expect(verification).toEqual({ verifiedRows: 12, brokenAtId: null });
  });

  it('role layanan tidak dapat mengubah, menghapus, atau mengosongkan audit', async () => {
    for (const role of ['apihub_mgmt', 'apihub_worker'] as const) {
      await expect(queryAs(database, role, `UPDATE audit_events SET reason = 'x'`)).rejects.toThrow(
        /permission denied/,
      );
      await expect(queryAs(database, role, 'DELETE FROM audit_events')).rejects.toThrow(
        /permission denied/,
      );
      await expect(queryAs(database, role, 'TRUNCATE audit_events')).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it('pemilik tabel pun ditolak trigger tambah-saja', async () => {
    await expect(
      queryAs(database, 'apihub_owner', `UPDATE audit_events SET reason = 'x'`),
    ).rejects.toThrow(/tambah-saja/);
    await expect(queryAs(database, 'apihub_owner', 'TRUNCATE audit_events')).rejects.toThrow(
      /tambah-saja/,
    );
  });

  it('hak role sesuai SDD §6.4: Management API tidak dapat menandai outbox', async () => {
    await expect(
      queryAs(database, 'apihub_mgmt', 'UPDATE outbox_events SET attempts = 1'),
    ).rejects.toThrow(/permission denied/);
    await expect(queryAs(database, 'apihub_mgmt', 'DELETE FROM outbox_events')).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      queryAs(database, 'apihub_worker', 'DELETE FROM outbox_events WHERE false'),
    ).resolves.toBeDefined();
    await expect(
      queryAs(database, 'apihub_worker', 'DELETE FROM access_grants WHERE false'),
    ).rejects.toThrow(/permission denied/);
    await expect(
      queryAs(database, 'apihub_mgmt', 'SELECT count(*) FROM _prisma_migrations'),
    ).rejects.toThrow(/permission denied/);
  });

  it('perubahan baris audit oleh superuser terdeteksi verifikasi rantai', async () => {
    await adminQuery(
      `ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_change;
       UPDATE audit_events SET reason = 'diubah' WHERE id = (SELECT id FROM audit_events ORDER BY id OFFSET 2 LIMIT 1);
       ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_change;`,
      database.name,
    );
    const verification = await verifyAuditChain(mgmt);
    expect(verification.brokenAtId).not.toBeNull();
    expect(verification.verifiedRows).toBeLessThan(12);
  });
});
