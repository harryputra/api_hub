import { homedir } from 'node:os';
import { join } from 'node:path';
import { UsageError } from './errors.js';

export interface CliConfig {
  /** Issuer realm `apihub-portal`; endpoint OIDC dibaca dari discovery-nya. */
  readonly issuerUrl: string;
  /** Basis URL Management API, tanpa `/management/v1`. */
  readonly managementUrl: string;
  readonly clientId: string;
  /** Berkas sesi (access dan refresh token), mode 0600. */
  readonly tokenFile: string;
}

/** Nilai bawaan stack dev (SDD §10.3): gateway 18080, Management API 18083. */
export const DEFAULT_ISSUER_URL = 'http://localhost:18080/realms/apihub-portal';
export const DEFAULT_MANAGEMENT_URL = 'http://localhost:18083';
export const DEFAULT_CLIENT_ID = 'apihub-admin-cli';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function httpUrl(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError(`${name} bukan URL yang valid.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new UsageError(`${name} harus http(s).`);
  if (url.username || url.password || url.search || url.hash) {
    throw new UsageError(`${name} tidak boleh memuat kredensial, query, atau fragmen.`);
  }
  return url;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/** URL `http:` ke host non-loopback mengirim token tanpa enkripsi; pemanggil diberi peringatan. */
export function isInsecureRemote(value: string): boolean {
  const url = new URL(value);
  return url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname);
}

export function loadCliConfig(env: Readonly<Record<string, string | undefined>>): CliConfig {
  const issuerUrl = trimTrailingSlash(
    httpUrl('APIHUB_ISSUER_URL', env['APIHUB_ISSUER_URL'] || DEFAULT_ISSUER_URL).href,
  );
  const managementUrl = trimTrailingSlash(
    httpUrl('APIHUB_MANAGEMENT_URL', env['APIHUB_MANAGEMENT_URL'] || DEFAULT_MANAGEMENT_URL).href,
  );
  const clientId = env['APIHUB_CLIENT_ID'] || DEFAULT_CLIENT_ID;
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(clientId))
    throw new UsageError('APIHUB_CLIENT_ID tidak valid.');
  const tokenFile = env['APIHUB_TOKEN_FILE'] || join(homedir(), '.apihub', 'token.json');
  return { issuerUrl, managementUrl, clientId, tokenFile };
}
