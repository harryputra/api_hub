import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Perlengkapan uji integrasi `@apihub/db/testing` untuk paket ini, Management API, dan Worker.
 * Wajib menunjuk server sekali pakai: setup membuat role layanan, mengatur ulang password-nya
 * dengan nilai uji, dan membuat basis data baru per berkas uji. Tidak dipakai kode produksi.
 *   TEST_DATABASE_ADMIN_URL  superuser PostgreSQL 17, misalnya postgresql://postgres:...@127.0.0.1:15499/postgres
 *   TEST_REDIS_URL           Valkey sekali pakai, misalnya redis://127.0.0.1:16399/15
 */
export const ADMIN_URL = process.env['TEST_DATABASE_ADMIN_URL'];
export const REDIS_URL = process.env['TEST_REDIS_URL'];
export const integrationEnabled = Boolean(ADMIN_URL && REDIS_URL);

/** Akar paket `@apihub/db` (berisi `prisma.config.ts`), baik dari `src/testing` maupun `dist/testing`. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Password khusus server uji sekali pakai; produksi memakai secret dari `.env` server.
const ROLE_PASSWORDS = {
  apihub_owner: 'it-owner-throwaway',
  apihub_mgmt: 'it-mgmt-throwaway',
  apihub_worker: 'it-worker-throwaway',
} as const;
export type ServiceRole = keyof typeof ROLE_PASSWORDS;

export interface TestDatabase {
  readonly name: string;
  urlFor(role: ServiceRole): string;
  readonly adminUrl: string;
  drop(): Promise<void>;
}

function withDatabase(url: string, database: string, user?: string, password?: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  if (user) parsed.username = user;
  if (password) parsed.password = password;
  return parsed.toString();
}

export async function adminQuery(sql: string, database = 'postgres'): Promise<pg.QueryResult> {
  if (!ADMIN_URL) throw new Error('TEST_DATABASE_ADMIN_URL tidak diisi.');
  const client = new pg.Client({ connectionString: withDatabase(ADMIN_URL, database) });
  await client.connect();
  try {
    return await client.query(sql);
  } finally {
    await client.end();
  }
}

/** Menjalankan Prisma CLI (devDependency paket ini) dengan `prisma.config.ts` paket. */
export function runPrisma(
  args: readonly string[],
  databaseUrl: string,
): { status: number; output: string } {
  const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  const result = spawnSync(process.execPath, [prismaCli, ...args], {
    cwd: PACKAGE_ROOT,
    env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    encoding: 'utf8',
  });
  return { status: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/** Basis data baru dimiliki `apihub_owner`, dimigrasi dengan `prisma migrate deploy`. */
export async function createTestDatabase(): Promise<TestDatabase> {
  if (!ADMIN_URL) throw new Error('TEST_DATABASE_ADMIN_URL tidak diisi.');
  for (const [role, password] of Object.entries(ROLE_PASSWORDS)) {
    await adminQuery(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE ${role} LOGIN PASSWORD '${password}';
      ELSE
        ALTER ROLE ${role} LOGIN PASSWORD '${password}';
      END IF;
    END $$;`);
  }
  const name = `apihub_it_${randomBytes(4).toString('hex')}`;
  await adminQuery(`CREATE DATABASE ${name} OWNER apihub_owner`);
  const adminUrl = withDatabase(ADMIN_URL, name);
  const urlFor = (role: ServiceRole) => withDatabase(ADMIN_URL, name, role, ROLE_PASSWORDS[role]);
  const migrate = runPrisma(['migrate', 'deploy'], urlFor('apihub_owner'));
  if (migrate.status !== 0) throw new Error(`prisma migrate deploy gagal:\n${migrate.output}`);
  return {
    name,
    urlFor,
    adminUrl,
    drop: async () => {
      await adminQuery(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    },
  };
}
