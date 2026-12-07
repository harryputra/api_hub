import { isIP } from 'node:net';
import type { DbClient } from './client.js';

export const AUDIT_ACTOR_TYPES = ['user', 'system', 'client'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const AUDIT_OUTCOMES = ['success', 'denied', 'failure'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/** Panjang `prev_hash` dan `hash` (SHA-256). */
export const AUDIT_HASH_BYTES = 32;

/**
 * Satu baris audit (TBL-31). `metadata` tidak boleh memuat secret maupun data pribadi dan
 * dibatasi 8 KB oleh CHECK basis data.
 */
export interface AuditEntry {
  readonly actorType: AuditActorType;
  /** ID pengguna, nama job, atau `client_id`. */
  readonly actorId: string;
  /** Misalnya `grant.revoked`. */
  readonly action: string;
  readonly outcome: AuditOutcome;
  readonly targetType?: string;
  readonly targetId?: string;
  readonly reason?: string;
  readonly requestId?: string;
  readonly sourceIp?: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly occurredAt?: Date;
}

/** Alamat yang tidak sah untuk kolom INET disimpan sebagai NULL, bukan menggagalkan transaksi. */
function normalizeIp(value: string | undefined): string | null {
  if (!value) return null;
  return isIP(value) === 0 ? null : value;
}

/**
 * Menulis audit dengan SQL berparameter. `id`, `prev_hash`, dan `hash` diisi trigger rantai hash.
 * Panggil di dalam transaksi yang sama dengan perubahan datanya: bila audit gagal ditulis,
 * perubahan ikut dibatalkan (SDD §8.5).
 */
export async function writeAudit(db: DbClient, entry: AuditEntry): Promise<void> {
  const metadata = entry.metadata === undefined ? null : JSON.stringify(entry.metadata);
  // id 0 hanya pengisi: trigger mengambil nilai sequence di bawah kunci rantai, sehingga nilai
  // bawaan kolom tidak ikut terpakai.
  await db.$executeRaw`
    INSERT INTO audit_events
      (id, occurred_at, actor_type, actor_id, action, target_type, target_id, outcome, reason,
       request_id, source_ip, metadata)
    VALUES
      (0, ${entry.occurredAt ?? new Date()}, ${entry.actorType}, ${entry.actorId}, ${entry.action},
       ${entry.targetType ?? null}, ${entry.targetId ?? null}, ${entry.outcome}, ${entry.reason ?? null},
       ${entry.requestId ?? null}, ${normalizeIp(entry.sourceIp)}::inet, ${metadata}::jsonb)`;
}

export interface AuditChainVerification {
  readonly verifiedRows: number;
  /** `id` baris pertama yang hash-nya tidak cocok atau tautannya putus; `null` bila utuh. */
  readonly brokenAtId: bigint | null;
}

interface ChainRow {
  id: bigint;
  prev_hash: Uint8Array;
  hash: Uint8Array;
  computed: Uint8Array;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return Buffer.from(left).equals(Buffer.from(right));
}

/**
 * Memeriksa rantai hash audit menurut urutan `id`: setiap `hash` dihitung ulang dengan fungsi
 * kanonik yang sama dengan trigger, dan setiap `prev_hash` harus sama dengan `hash` baris
 * sebelumnya (baris pertama: 32 byte nol). Dipakai uji integrasi R0; job harian di Worker (R1).
 */
export async function verifyAuditChain(
  db: DbClient,
  batchSize = 1_000,
): Promise<AuditChainVerification> {
  let previous: Uint8Array = new Uint8Array(AUDIT_HASH_BYTES);
  let afterId = 0n;
  let verifiedRows = 0;
  for (;;) {
    const rows = await db.$queryRaw<ChainRow[]>`
      SELECT a.id, a.prev_hash, a.hash, sha256(a.prev_hash || apihub_audit_canonical(a)) AS computed
      FROM audit_events a
      WHERE a.id > ${afterId}
      ORDER BY a.id
      LIMIT ${batchSize}`;
    for (const row of rows) {
      if (!sameBytes(row.prev_hash, previous) || !sameBytes(row.hash, row.computed)) {
        return { verifiedRows, brokenAtId: row.id };
      }
      previous = row.hash;
      afterId = row.id;
      verifiedRows += 1;
    }
    if (rows.length < batchSize) return { verifiedRows, brokenAtId: null };
  }
}
