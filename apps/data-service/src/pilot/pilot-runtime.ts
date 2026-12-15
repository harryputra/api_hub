import { PILOT_ENDPOINTS, type DomainCode } from '@apihub/contracts';
import type { Logger } from '@apihub/observability';
import { loadDescriptorDirectory } from '@apihub/source-descriptor';
import {
  createEngineRegistry,
  type EngineRegistryOptions,
  type JsonFetcher,
  type PseudonymProvider,
  type ResourceEngine,
} from '@apihub/source-engine';
import { Pseudonymizer } from '../adapters/pseudonym.js';
import {
  ResilientSourceClient,
  SourceCallError,
  sourceProblem,
} from '../adapters/resilient-source.js';
import type { DataServiceConfig } from '../config.js';
import { engineObserver, sourceObserver, type DataServiceMetrics } from '../metrics.js';
import { createPilotSources, type PilotSources } from './pilot-sources.js';

/** Kunci pseudonim per domain ADR-008; awalan deskriptor `lec` menjadi `lec_` seperti API-01. */
export function pseudonymProvider(config: DataServiceConfig): PseudonymProvider {
  const keys: Partial<Record<DomainCode, string>> = {
    publication: config.PSEUDONYM_KEY_PUBLICATION,
    employee: config.PSEUDONYM_KEY_EMPLOYEE,
    ...(config.PSEUDONYM_KEY_ACADEMIC === undefined
      ? {}
      : { academic: config.PSEUDONYM_KEY_ACADEMIC }),
  };
  return (domain, prefix) => {
    const key = keys[domain];
    if (key === undefined) return undefined;
    const pseudonymizer = new Pseudonymizer(`${prefix}_`, key);
    return (naturalId) => pseudonymizer.pseudonym(naturalId);
  };
}

/** Pengambil JSON mesin HTTP: resiliensi SDD §5.6 dan pemetaan galat hulu yang sama dengan API-01. */
export function resilientFetcher(client: ResilientSourceClient): JsonFetcher {
  return async (url, headers, deadline) => {
    try {
      return await client.getJson(url, headers, deadline);
    } catch (error) {
      if (error instanceof SourceCallError) throw sourceProblem(error);
      throw error;
    }
  };
}

export interface PilotRuntimeOptions {
  readonly directory: string;
  readonly config: DataServiceConfig;
  readonly metrics: DataServiceMetrics;
  readonly logger: Logger;
  /** Kredensial `SOURCE_*` (produksi: `process.env`). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Hanya uji integrasi: alamat pengganti host koneksi SQL dan `base_url` koneksi http. */
  readonly sqlEndpointFor?: EngineRegistryOptions['sqlEndpointFor'];
  readonly httpBaseUrlFor?: EngineRegistryOptions['httpBaseUrlFor'];
}

/**
 * Memuat deskriptor, merakit mesin semua endpoint `PILOT_ENDPOINTS`, dan menyiapkan penutupnya.
 * Deskriptor tidak sah, env kredensial kosong, atau kunci pseudonim yang kurang menggagalkan start.
 */
export function loadPilotSources(options: PilotRuntimeOptions): PilotSources {
  const { set, issues } = loadDescriptorDirectory(options.directory);
  for (const issue of issues.filter(({ severity }) => severity === 'warning')) {
    options.logger.warn(
      { file: issue.file, path: issue.path, code: issue.code },
      `deskriptor sumber: ${issue.message}`,
    );
  }
  const errors = issues.filter(({ severity }) => severity === 'error');
  if (errors.length > 0) {
    const lines = errors.map(
      (issue) => `${issue.file} ${issue.path} ${issue.code}: ${issue.message}`,
    );
    throw new Error(`Deskriptor sumber tidak sah:\n- ${lines.join('\n- ')}`);
  }

  const clients: ResilientSourceClient[] = [];
  const registry = createEngineRegistry(set, {
    descriptorIds: PILOT_ENDPOINTS.map((binding) => binding.descriptorId),
    env: options.env,
    pseudonyms: pseudonymProvider(options.config),
    fetcherFor: (connection) => {
      const client = new ResilientSourceClient(
        sourceObserver(options.metrics, `pilot:${connection.id}`),
      );
      clients.push(client);
      return resilientFetcher(client);
    },
    observerFor: (descriptorId) => engineObserver(options.metrics, `pilot:${descriptorId}`),
    onBackgroundError: (connection, error) =>
      options.logger.warn({ connection, error: error.message }, 'koneksi sistem sumber bermasalah'),
    ...(options.sqlEndpointFor ? { sqlEndpointFor: options.sqlEndpointFor } : {}),
    ...(options.httpBaseUrlFor ? { httpBaseUrlFor: options.httpBaseUrlFor } : {}),
  });
  const engines = registry.ids.flatMap((id): ResourceEngine[] => {
    const engine = registry.get(id);
    return engine ? [engine] : [];
  });
  // Registri hanya membangun mesin untuk id PILOT_ENDPOINTS, jadi setiap mesin punya binding.
  return createPilotSources(engines, async () => {
    for (const client of clients) client.shutdown();
    await registry.close();
  });
}
