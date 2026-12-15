import type {
  ConnectionDescriptor,
  DescriptorSet,
  HttpConnectionDescriptor,
  ResourceDescriptor,
  SqlConnectionDescriptor,
} from '@apihub/source-descriptor';
import { Bulkhead } from './bulkhead.js';
import type { EngineObserver, ResourceEngine } from './engine.js';
import { HttpResourceEngine, type JsonFetcher } from './http/http-engine.js';
import { TokenBucket } from './http/token-bucket.js';
import type { PseudonymProvider } from './record.js';
import type { SqlDriver, SqlEndpoint } from './sql/driver.js';
import { createMysqlDriver } from './sql/mysql.js';
import { createPostgresDriver } from './sql/postgres.js';
import { SqlResourceEngine } from './sql/sql-engine.js';

/** Antrean bulkhead per koneksi: dua kali kapasitas pool, tunggu paling lama satu detik. */
const BULKHEAD_QUEUE_FACTOR = 2;
const BULKHEAD_MAX_WAIT_MS = 1_000;

export interface EngineRegistryOptions {
  /** Id deskriptor yang dilayani; deskriptor lain di kumpulan tidak membuka koneksi. */
  readonly descriptorIds: readonly string[];
  /** Nilai env kredensial `SOURCE_*` (produksi: `process.env`). */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly pseudonyms: PseudonymProvider;
  /** Pengambil JSON tahan gangguan untuk satu koneksi http. */
  readonly fetcherFor: (connection: HttpConnectionDescriptor) => JsonFetcher;
  readonly observerFor: (descriptorId: string) => EngineObserver;
  /** Galat latar pool (klien menganggur putus); dicatat pemanggil. */
  readonly onBackgroundError: (connectionId: string, error: Error) => void;
  /** Hanya uji integrasi: alamat pengganti host koneksi SQL (Docker ke host). */
  readonly sqlEndpointFor?: (connection: SqlConnectionDescriptor) => SqlEndpoint | undefined;
  /** Hanya uji integrasi: `base_url` pengganti koneksi http (Docker ke host). */
  readonly httpBaseUrlFor?: (connection: HttpConnectionDescriptor) => string | undefined;
}

export interface EngineRegistry {
  get(descriptorId: string): ResourceEngine | undefined;
  readonly ids: readonly string[];
  close(): Promise<void>;
}

function requireEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  connectionId: string,
): string {
  const value = env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`Koneksi ${connectionId}: env ${name} belum diisi.`);
  }
  return value;
}

function assertPseudonymKeys(resource: ResourceDescriptor, pseudonyms: PseudonymProvider): void {
  for (const [name, field] of Object.entries(resource.fields)) {
    const configs = [
      ...(field.pseudonym ? [[name, field.pseudonym] as const] : []),
      ...Object.entries(field.items ?? {}).flatMap(([itemName, item]) =>
        item.pseudonym ? [[`${name}.${itemName}`, item.pseudonym] as const] : [],
      ),
    ];
    for (const [where, config] of configs) {
      if (!pseudonyms(config.key, config.prefix)) {
        throw new Error(
          `Deskriptor ${resource.id}: kunci pseudonim domain ${config.key} untuk ${where} belum dikonfigurasi.`,
        );
      }
    }
  }
}

/**
 * Merakit mesin per deskriptor dari kumpulan yang sudah lolos validasi. Satu pool dan satu bulkhead
 * per koneksi SQL, satu pembatas laju per koneksi HTTP. Semua kekurangan konfigurasi (env kosong,
 * kunci pseudonim, strategi belum didukung) menggagalkan start, bukan request pertama.
 */
export function createEngineRegistry(
  set: DescriptorSet,
  options: EngineRegistryOptions,
): EngineRegistry {
  const connections = new Map<string, ConnectionDescriptor>(
    set.connections.map(({ descriptor }) => [descriptor.id, descriptor]),
  );
  const resources = new Map<string, ResourceDescriptor>(
    set.resources.map(({ descriptor }) => [descriptor.id, descriptor]),
  );
  const drivers = new Map<string, { driver: SqlDriver; bulkhead: Bulkhead }>();
  const limiters = new Map<string, TokenBucket | undefined>();
  const engines = new Map<string, ResourceEngine>();

  const sqlDriver = (connection: SqlConnectionDescriptor) => {
    let entry = drivers.get(connection.id);
    if (!entry) {
      const credentials = {
        user: requireEnv(options.env, connection.username_env, connection.id),
        password: requireEnv(options.env, connection.password_env, connection.id),
      };
      const onError = (error: Error) => options.onBackgroundError(connection.id, error);
      const endpoint = options.sqlEndpointFor?.(connection);
      const driver =
        connection.kind === 'postgresql'
          ? createPostgresDriver(connection, credentials, onError, endpoint)
          : createMysqlDriver(connection, credentials, onError, endpoint);
      entry = {
        driver,
        bulkhead: new Bulkhead(
          driver.poolSize,
          driver.poolSize * BULKHEAD_QUEUE_FACTOR,
          BULKHEAD_MAX_WAIT_MS,
        ),
      };
      drivers.set(connection.id, entry);
    }
    return entry;
  };

  const close = async () => {
    await Promise.allSettled([...drivers.values()].map(({ driver }) => driver.close()));
  };

  try {
    for (const id of options.descriptorIds) {
      const descriptor = resources.get(id);
      if (!descriptor) throw new Error(`Deskriptor ${id} tidak ada di kumpulan.`);
      const connection = connections.get(descriptor.connection);
      if (!connection)
        throw new Error(`Deskriptor ${id}: koneksi ${descriptor.connection} tidak ada.`);
      assertPseudonymKeys(descriptor, options.pseudonyms);
      const observer = options.observerFor(id);

      if (descriptor.strategy === 'http') {
        if (connection.kind !== 'http') throw new Error(`Deskriptor ${id}: koneksi bukan http.`);
        if (!limiters.has(connection.id)) {
          limiters.set(
            connection.id,
            connection.rate_limit_per_second === undefined
              ? undefined
              : new TokenBucket(connection.rate_limit_per_second),
          );
        }
        const limiter = limiters.get(connection.id);
        const baseUrl = options.httpBaseUrlFor?.(connection);
        engines.set(
          id,
          new HttpResourceEngine({
            descriptor,
            connection: baseUrl === undefined ? connection : { ...connection, base_url: baseUrl },
            fetchJson: options.fetcherFor(connection),
            ...(limiter ? { limiter } : {}),
            secret: (name) => options.env[name],
            pseudonyms: options.pseudonyms,
            observer,
          }),
        );
        continue;
      }
      if (descriptor.strategy === 'replica') {
        throw new Error(`Deskriptor ${id}: strategi replica dilayani Worker (pilot tahap A3).`);
      }
      if (connection.kind === 'http') throw new Error(`Deskriptor ${id}: koneksi bukan SQL.`);
      const { driver, bulkhead } = sqlDriver(connection);
      engines.set(
        id,
        new SqlResourceEngine({
          descriptor,
          connection,
          driver,
          bulkhead,
          pseudonyms: options.pseudonyms,
          observer,
        }),
      );
    }
  } catch (error) {
    // Pool yang sudah terbentuk ditutup agar proses yang gagal start tidak menggantung.
    void close();
    throw error;
  }

  return {
    get: (descriptorId) => engines.get(descriptorId),
    ids: [...engines.keys()],
    close,
  };
}
