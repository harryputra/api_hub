import { parseArgs } from 'node:util';
import {
  bootstrapGrantRequestSchema,
  grantActionRequestSchema,
  type GrantAction,
} from '@apihub/contracts';
import type { z } from 'zod';
import { isInsecureRemote, loadCliConfig, type CliConfig } from './config.js';
import { ApiError, AuthError, UsageError } from './errors.js';
import { ManagementClient } from './management-client.js';
import type { Clock, FetchLike } from './oidc.js';
import { SessionManager } from './session.js';
import { TokenStore } from './token-store.js';

/** Semua efek samping CLI disuntikkan agar perintah dapat diuji tanpa jaringan dan berkas asli. */
export interface CliIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly http: FetchLike;
  readonly clock: Clock;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly readTextFile: (path: string) => Promise<string>;
}

/** Kode keluar: 0 sukses, 1 galat API atau tak terduga, 2 pemakaian salah, 3 perlu login. */
export const EXIT = { ok: 0, failure: 1, usage: 2, auth: 3 } as const;

export const USAGE = `Pemakaian: apihub-admin <perintah> [opsi]

Perintah:
  login                                    Login lewat browser (Device Authorization Grant).
  logout                                   Mencabut sesi lalu menghapus token lokal.
  whoami                                   Identitas pada sesi tersimpan (tanpa verifikasi).
  grants bootstrap --file <berkas.json>    API-30: grant bootstrap R0 (khusus platform_admin).
  grants list --application <uuid>         Daftar grant satu aplikasi.
  grants show <grant-id>                   Detail satu grant.
  grants suspend <grant-id> --reason <teks> [--expected-version <n>]
  grants resume <grant-id> --reason <teks> [--expected-version <n>]
  grants revoke <grant-id> --reason <teks> [--expected-version <n>]

Variabel lingkungan:
  APIHUB_ISSUER_URL       bawaan http://localhost:18080/realms/apihub-portal
  APIHUB_MANAGEMENT_URL   bawaan http://localhost:18083
  APIHUB_CLIENT_ID        bawaan apihub-admin-cli
  APIHUB_TOKEN_FILE       bawaan ~/.apihub/token.json

Kode keluar: 0 sukses, 1 galat API, 2 pemakaian salah, 3 perlu login.
`;

const OPTIONS = {
  file: { type: 'string' },
  application: { type: 'string' },
  reason: { type: 'string' },
  'expected-version': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

type OptionValues = {
  file?: string | undefined;
  application?: string | undefined;
  reason?: string | undefined;
  'expected-version'?: string | undefined;
  help?: boolean | undefined;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BOOTSTRAP_FILE_BYTES = 64 * 1024;
const GRANT_ACTIONS: readonly GrantAction[] = ['suspend', 'resume', 'revoke'];

function uuid(value: string | undefined, name: string): string {
  if (!value || !UUID_PATTERN.test(value)) throw new UsageError(`${name} harus berupa UUID.`);
  return value.toLowerCase();
}

function validate<T extends z.ZodType>(schema: T, data: unknown, what: string): z.output<T> {
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues
    .slice(0, 10)
    .map((issue) => `  - ${issue.path.map(String).join('.') || '(akar)'}: ${issue.message}`);
  throw new UsageError(`${what} tidak valid:\n${issues.join('\n')}`);
}

function printJson(io: CliIo, value: unknown): void {
  io.out(`${JSON.stringify(value, null, 2)}\n`);
}

/** Klaim access token untuk `whoami`; hanya tampilan, keabsahan diperiksa Management API. */
function decodeClaims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) throw new AuthError('Token tersimpan rusak; jalankan `apihub-admin login`.');
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    if (typeof claims === 'object' && claims !== null) return claims as Record<string, unknown>;
  } catch (error) {
    throw new AuthError('Token tersimpan rusak; jalankan `apihub-admin login`.', { cause: error });
  }
  throw new AuthError('Token tersimpan rusak; jalankan `apihub-admin login`.');
}

async function login(io: CliIo, session: SessionManager): Promise<number> {
  const stored = await session.login((prompt) => {
    io.err(
      [
        'Buka alamat berikut di browser dan setujui login:',
        `  ${prompt.verificationUriComplete ?? prompt.verificationUri}`,
        `Kode perangkat: ${prompt.userCode} (berlaku ${Math.floor(prompt.expiresInSeconds / 60)} menit)`,
        'Menunggu persetujuan...',
        '',
      ].join('\n'),
    );
  });
  io.err(
    `Login berhasil. Sesi berlaku sampai ${new Date(stored.expires_at * 1000).toISOString()} dan diperbarui otomatis.\n`,
  );
  return EXIT.ok;
}

async function logout(io: CliIo, session: SessionManager): Promise<number> {
  const result = await session.logout();
  if (!result.hadSession) io.err('Tidak ada sesi tersimpan.\n');
  else if (result.revokeError)
    io.err(`Token lokal dihapus; pencabutan di server gagal: ${result.revokeError}\n`);
  else
    io.err(result.revoked ? 'Sesi dicabut dan token lokal dihapus.\n' : 'Token lokal dihapus.\n');
  return EXIT.ok;
}

async function whoami(io: CliIo, session: SessionManager): Promise<number> {
  const stored = await session.current();
  if (!stored) throw new AuthError('Belum login; jalankan `apihub-admin login`.');
  const claims = decodeClaims(stored.access_token);
  const pick = (name: string) => (typeof claims[name] === 'string' ? claims[name] : null);
  printJson(io, {
    subject: pick('sub'),
    email: pick('email'),
    username: pick('preferred_username'),
    authorized_party: pick('azp'),
    issuer: stored.issuer,
    access_token_expires_at: new Date(stored.expires_at * 1000).toISOString(),
  });
  return EXIT.ok;
}

async function grants(
  io: CliIo,
  client: ManagementClient,
  subcommand: string | undefined,
  args: readonly string[],
  values: OptionValues,
): Promise<number> {
  if (subcommand === 'bootstrap') {
    if (!values.file) throw new UsageError('grants bootstrap membutuhkan --file <berkas.json>.');
    let text: string;
    try {
      text = await io.readTextFile(values.file);
    } catch (error) {
      throw new UsageError(
        `Berkas ${values.file} tidak dapat dibaca: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (Buffer.byteLength(text, 'utf8') > MAX_BOOTSTRAP_FILE_BYTES)
      throw new UsageError('Berkas melebihi 64 KB.');
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new UsageError('Berkas bukan JSON yang valid.');
    }
    const request = validate(bootstrapGrantRequestSchema, data, 'Berkas grant bootstrap');
    printJson(io, await client.post('/admin/bootstrap-grants', request));
    return EXIT.ok;
  }
  if (subcommand === 'list') {
    const applicationId = uuid(values.application, '--application');
    printJson(io, await client.get(`/applications/${applicationId}/grants`));
    return EXIT.ok;
  }
  if (subcommand === 'show') {
    printJson(io, await client.get(`/grants/${uuid(args[0], 'grant-id')}`));
    return EXIT.ok;
  }
  const action = GRANT_ACTIONS.find((candidate) => candidate === subcommand);
  if (action) {
    const grantId = uuid(args[0], 'grant-id');
    const version = values['expected-version'];
    if (version !== undefined && !/^\d{1,9}$/.test(version)) {
      throw new UsageError('--expected-version harus bilangan bulat ≥ 0.');
    }
    const request = validate(
      grantActionRequestSchema,
      {
        reason: values.reason,
        ...(version !== undefined ? { expected_version: Number(version) } : {}),
      },
      'Argumen aksi grant',
    );
    printJson(io, await client.post(`/grants/${grantId}/${action}`, request));
    return EXIT.ok;
  }
  throw new UsageError(`Subperintah grants tidak dikenal: ${subcommand ?? '(kosong)'}.`);
}

function report(io: CliIo, error: unknown): number {
  if (error instanceof UsageError) {
    io.err(`${error.message}\n\nJalankan \`apihub-admin help\` untuk bantuan.\n`);
    return EXIT.usage;
  }
  if (error instanceof AuthError) {
    io.err(`${error.message}\n`);
    return EXIT.auth;
  }
  if (error instanceof ApiError) {
    const reference = error.requestId ? ` (request_id ${error.requestId})` : '';
    io.err(`Galat ${error.status} ${error.code}: ${error.detail}${reference}\n`);
    return error.status === 401 ? EXIT.auth : EXIT.failure;
  }
  io.err(`Galat tak terduga: ${error instanceof Error ? error.message : String(error)}\n`);
  return EXIT.failure;
}

function warnInsecure(io: CliIo, config: CliConfig): void {
  for (const [name, url] of [
    ['APIHUB_ISSUER_URL', config.issuerUrl],
    ['APIHUB_MANAGEMENT_URL', config.managementUrl],
  ] as const) {
    if (isInsecureRemote(url))
      io.err(`Peringatan: ${name} memakai http ke host non-lokal; token terkirim tanpa TLS.\n`);
  }
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let values: OptionValues;
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: [...argv],
      options: OPTIONS,
      allowPositionals: true,
      strict: true,
    }));
  } catch (error) {
    return report(io, new UsageError(error instanceof Error ? error.message : String(error)));
  }
  const [command, subcommand, ...rest] = positionals;
  if (values.help || command === undefined || command === 'help') {
    io.out(USAGE);
    return EXIT.ok;
  }
  try {
    const config = loadCliConfig(io.env);
    warnInsecure(io, config);
    const session = new SessionManager({
      http: io.http,
      clock: io.clock,
      store: new TokenStore(config.tokenFile),
      config,
    });
    switch (command) {
      case 'login':
        return await login(io, session);
      case 'logout':
        return await logout(io, session);
      case 'whoami':
        return await whoami(io, session);
      case 'grants':
        return await grants(
          io,
          new ManagementClient(io.http, config.managementUrl, () => session.accessToken()),
          subcommand,
          rest,
          values,
        );
      default:
        throw new UsageError(`Perintah tidak dikenal: ${command}.`);
    }
  } catch (error) {
    return report(io, error);
  }
}
