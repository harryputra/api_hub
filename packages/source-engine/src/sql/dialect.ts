import { SQL_IDENTIFIER_PATTERN, type SqlKind } from '@apihub/source-descriptor';

/**
 * Perbedaan sintaks PostgreSQL dan MySQL yang dipakai mesin. Pengenal selalu dikutip dan diperiksa
 * ulang dengan pola aman deskriptor; nilai tidak pernah disisipkan ke teks SQL.
 */
export interface SqlDialect {
  readonly kind: SqlKind;
  quote(identifier: string): string;
  /** Penanda parameter ke-`position` (mulai 1). */
  placeholder(position: number): string;
  /** Petunjuk batas waktu sisi server tepat sesudah `SELECT` (MySQL); kosong untuk PostgreSQL. */
  selectHint(timeoutMs: number): string;
  /** Nilai boolean predikat tetap deskriptor dalam bentuk yang dipahami sumber. */
  booleanValue(value: boolean): boolean | number;
}

function assertIdentifier(identifier: string): void {
  // Pertahanan berlapis: deskriptor sudah divalidasi, tetapi pengenal adalah satu-satunya teks
  // non-parameter di kueri.
  if (!SQL_IDENTIFIER_PATTERN.test(identifier)) {
    throw new Error(`Pengenal SQL tidak aman: ${JSON.stringify(identifier.slice(0, 80))}.`);
  }
}

export function assertTimeoutMs(timeoutMs: number): void {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600_000) {
    throw new Error('Batas waktu kueri tidak sah.');
  }
}

export const POSTGRES_DIALECT: SqlDialect = {
  kind: 'postgresql',
  quote(identifier) {
    assertIdentifier(identifier);
    return `"${identifier}"`;
  },
  placeholder: (position) => `$${position}`,
  selectHint(timeoutMs) {
    // PostgreSQL memakai SET statement_timeout per koneksi (lihat driver).
    assertTimeoutMs(timeoutMs);
    return '';
  },
  booleanValue: (value) => value,
};

export const MYSQL_DIALECT: SqlDialect = {
  kind: 'mysql',
  quote(identifier) {
    assertIdentifier(identifier);
    return `\`${identifier}\``;
  },
  placeholder: () => '?',
  selectHint(timeoutMs) {
    // Hint MySQL 5.7.8+ untuk SELECT hanya-baca; MariaDB memakai sintaks lain (di luar pilot).
    assertTimeoutMs(timeoutMs);
    return `/*+ MAX_EXECUTION_TIME(${timeoutMs}) */ `;
  },
  booleanValue: (value) => (value ? 1 : 0),
};

export function dialectFor(kind: SqlKind): SqlDialect {
  return kind === 'postgresql' ? POSTGRES_DIALECT : MYSQL_DIALECT;
}
