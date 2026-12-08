import {
  HEARTBEAT_LUA,
  POLICY_INVALIDATE_CHANNEL,
  PolicyCompileError,
  POLICY_META_KEY,
  WRITE_POLICY_LUA,
  compileClientPolicy,
  policyKey,
  type CompileInput,
} from '@apihub/policy';
import { Redis } from 'ioredis';
import { Prisma, type PrismaClient } from './client.js';
import {
  PolicyDataError,
  loadPolicyInput,
  loadPolicyInputInTransaction,
  type PolicyLoadOptions,
} from './policy-input.js';

/** Perintah Lua penulis kebijakan (ADR-003); didaftarkan lewat opsi `scripts` ioredis. */
interface PolicyScriptCommands {
  apihubWritePolicy(
    key: string,
    generation: string,
    snapshot: string,
    channel: string,
    clientId: string,
  ): Promise<number>;
  apihubHeartbeat(key: string, refreshedAt: string, writer: string): Promise<number>;
}

export type PolicyRedis = Redis & PolicyScriptCommands;

export interface PolicyRedisOptions {
  readonly url: string;
  /** Pengguna ACL `cp` (SDD §6.5). */
  readonly username?: string;
  readonly password?: string;
  readonly connectionName?: string;
}

/**
 * Klien Redis penulis kebijakan. Perintah gagal cepat (satu percobaan ulang, batas waktu 2 detik)
 * agar jalur cepat tidak menahan request; jalur terjamin lewat outbox menutup kegagalannya.
 */
export function createPolicyRedis(options: PolicyRedisOptions): PolicyRedis {
  const redis = new Redis(options.url, {
    ...(options.username ? { username: options.username } : {}),
    ...(options.password ? { password: options.password } : {}),
    ...(options.connectionName ? { connectionName: options.connectionName } : {}),
    maxRetriesPerRequest: 1,
    commandTimeout: 2_000,
    connectTimeout: 5_000,
    scripts: {
      apihubWritePolicy: { numberOfKeys: 1, lua: WRITE_POLICY_LUA },
      apihubHeartbeat: { numberOfKeys: 1, lua: HEARTBEAT_LUA },
    },
  });
  // Perintah di atas didaftarkan oleh opsi `scripts`; tipe Redis tidak mengenal perintah kustom.
  return redis as PolicyRedis;
}

export interface PublishResult {
  readonly clientId: string;
  readonly generation: number;
  /** `false` bila Redis sudah menyimpan generation yang sama atau lebih baru. */
  readonly written: boolean;
}

/** Mengompilasi lalu menulis snapshot secara bersyarat dan menerbitkan invalidasi (satu skrip Lua). */
export async function publishClientPolicy(
  redis: PolicyRedis,
  input: CompileInput,
): Promise<PublishResult> {
  const policy = compileClientPolicy(input);
  const written = await redis.apihubWritePolicy(
    policyKey(policy.client_id),
    String(policy.generation),
    JSON.stringify(policy),
    POLICY_INVALIDATE_CHANNEL,
    policy.client_id,
  );
  return { clientId: policy.client_id, generation: policy.generation, written: written === 1 };
}

/** Muat dari PostgreSQL (REPEATABLE READ) lalu terbitkan. `null` bila client tidak ada. */
export async function refreshClientPolicy(
  prisma: PrismaClient,
  redis: PolicyRedis,
  clientId: string,
  options: PolicyLoadOptions,
): Promise<PublishResult | null> {
  const input = await loadPolicyInput(prisma, clientId, options);
  return input ? publishClientPolicy(redis, input) : null;
}

/** Kunci advisory sinkron penuh: hanya satu replika Worker yang menjalankannya. */
export const FULL_SYNC_LOCK_KEY = 7_262_002;

export type FullSyncResult =
  | { readonly status: 'skipped' }
  | {
      readonly status: 'completed';
      readonly clients: number;
      readonly written: number;
      readonly failedClientIds: readonly string[];
      readonly generation: number;
    };

export interface FullSyncOptions extends PolicyLoadOptions {
  readonly writer: string;
  /** Dipanggil untuk client yang datanya tidak dapat dikompilasi; client itu tetap ditolak. */
  readonly onClientError?: (clientId: string, error: unknown) => void;
}

/**
 * Sinkron penuh (ADR-003 §4, RB-01): tulis ulang snapshot semua client dari satu potret
 * REPEATABLE READ, lalu baru menulis `policy:meta`. Galat Redis membatalkan sinkron sehingga meta
 * tidak ditulis; client yang datanya rusak dilewati (tetap ditolak, *fail closed*) dan dilaporkan.
 */
export async function fullSync(
  prisma: PrismaClient,
  redis: PolicyRedis,
  options: FullSyncOptions,
): Promise<FullSyncResult> {
  return prisma.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(${FULL_SYNC_LOCK_KEY}::bigint) AS locked`;
      if (!lock?.locked) return { status: 'skipped' } as const;
      const clients = await tx.oAuthClient.findMany({
        select: { keycloakClientId: true },
        orderBy: { id: 'asc' },
      });
      let written = 0;
      let generation = 0;
      const failedClientIds: string[] = [];
      for (const { keycloakClientId } of clients) {
        let input: CompileInput | null;
        try {
          input = await loadPolicyInputInTransaction(tx, keycloakClientId, options);
        } catch (error) {
          if (!(error instanceof PolicyDataError)) throw error;
          failedClientIds.push(keycloakClientId);
          options.onClientError?.(keycloakClientId, error);
          continue;
        }
        if (!input) continue;
        let result: PublishResult;
        try {
          result = await publishClientPolicy(redis, input);
        } catch (error) {
          if (error instanceof PolicyCompileError) {
            failedClientIds.push(keycloakClientId);
            options.onClientError?.(keycloakClientId, error);
            continue;
          }
          throw error;
        }
        if (result.written) written += 1;
        generation = Math.max(generation, result.generation);
      }
      await redis.hset(POLICY_META_KEY, {
        generation: String(generation),
        refreshed_at: (options.now ?? new Date()).toISOString(),
        writer: options.writer,
      });
      return {
        status: 'completed',
        clients: clients.length,
        written,
        failedClientIds,
        generation,
      } as const;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 120_000 },
  );
}

export type HeartbeatResult = 'refreshed' | 'meta_missing';

/**
 * Heartbeat `policy:meta` (ADR-003 §4): hanya setelah `SELECT 1` ke PostgreSQL berhasil, dan hanya
 * menyegarkan meta yang sudah ada. Galat PostgreSQL atau Redis dilempar ke pemanggil.
 */
export async function heartbeat(
  prisma: PrismaClient,
  redis: PolicyRedis,
  writer: string,
  now: Date = new Date(),
): Promise<HeartbeatResult> {
  await prisma.$queryRaw`SELECT 1`;
  const refreshed = await redis.apihubHeartbeat(POLICY_META_KEY, now.toISOString(), writer);
  return refreshed === 1 ? 'refreshed' : 'meta_missing';
}

export async function isPolicyMetaPresent(redis: Redis): Promise<boolean> {
  return (await redis.exists(POLICY_META_KEY)) === 1;
}
