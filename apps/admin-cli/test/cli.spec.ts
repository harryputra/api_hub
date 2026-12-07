import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, runCli, type CliIo } from '../src/cli.js';
import type { StoredSession } from '../src/token-store.js';

const ISSUER = 'http://localhost:18080/realms/apihub-portal';
const MANAGEMENT = 'http://localhost:18083';
const TOKEN_ENDPOINT = `${ISSUER}/protocol/openid-connect/token`;
const DEVICE_ENDPOINT = `${ISSUER}/protocol/openid-connect/auth/device`;
const REVOKE_ENDPOINT = `${ISSUER}/protocol/openid-connect/revoke`;
const GRANT_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d02';
const APPLICATION_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d01';
const START = Date.parse('2026-12-08T03:00:00Z');

interface Call {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string | null;
}

type Handler = (call: Call) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function accessToken(claims: Record<string, unknown>): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.signature`;
}

const DISCOVERY = {
  issuer: ISSUER,
  token_endpoint: TOKEN_ENDPOINT,
  device_authorization_endpoint: DEVICE_ENDPOINT,
  revocation_endpoint: REVOKE_ENDPOINT,
};

describe('apihub-admin', () => {
  let directory: string;
  let tokenFile: string;
  let now: number;
  let stdout: string;
  let stderr: string;
  let calls: Call[];
  let routes: Map<string, Handler>;
  let files: Map<string, string>;

  function route(method: string, url: string, handler: Handler): void {
    routes.set(`${method} ${url}`, handler);
  }

  const io = (env: Record<string, string> = {}): CliIo => ({
    env: {
      APIHUB_ISSUER_URL: ISSUER,
      APIHUB_MANAGEMENT_URL: MANAGEMENT,
      APIHUB_TOKEN_FILE: tokenFile,
      ...env,
    },
    http: async (input, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers).entries());
      const call: Call = {
        method: init?.method ?? 'GET',
        url: input,
        headers,
        body: typeof init?.body === 'string' ? init.body : null,
      };
      calls.push(call);
      const handler = routes.get(`${call.method} ${input}`);
      if (!handler) return json({ error: 'not_routed' }, 599);
      return handler(call);
    },
    clock: {
      now: () => now,
      sleep: (ms) => {
        now += ms;
        return Promise.resolve();
      },
    },
    out: (text) => {
      stdout += text;
    },
    err: (text) => {
      stderr += text;
    },
    readTextFile: (path) => {
      const content = files.get(path);
      return content === undefined
        ? Promise.reject(new Error(`ENOENT: ${path}`))
        : Promise.resolve(content);
    },
  });

  async function storeSession(overrides: Partial<StoredSession> = {}): Promise<void> {
    const session: StoredSession = {
      issuer: ISSUER,
      client_id: 'apihub-admin-cli',
      access_token: accessToken({
        sub: 'kc-admin',
        email: 'admin@demo.apihub.invalid',
        azp: 'apihub-admin-cli',
      }),
      refresh_token: 'refresh-lama',
      expires_at: Math.floor(START / 1000) + 300,
      refresh_expires_at: Math.floor(START / 1000) + 1800,
      ...overrides,
    };
    await mkdir(dirname(tokenFile), { recursive: true });
    await writeFile(tokenFile, JSON.stringify(session));
  }

  async function storedSession(): Promise<StoredSession> {
    return JSON.parse(await readFile(tokenFile, 'utf8')) as StoredSession;
  }

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'apihub-cli-'));
    tokenFile = join(directory, 'sesi', 'token.json');
    now = START;
    stdout = '';
    stderr = '';
    calls = [];
    routes = new Map();
    files = new Map();
    route('GET', `${ISSUER}/.well-known/openid-configuration`, () => json(DISCOVERY));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  describe('argumen', () => {
    it('help dan tanpa argumen menampilkan pemakaian', async () => {
      expect(await runCli([], io())).toBe(EXIT.ok);
      expect(stdout).toContain('Pemakaian: apihub-admin');
      stdout = '';
      expect(await runCli(['--help'], io())).toBe(EXIT.ok);
      expect(stdout).toContain('grants bootstrap');
    });

    it('perintah atau opsi tak dikenal: kode 2', async () => {
      expect(await runCli(['hapus-semua'], io())).toBe(EXIT.usage);
      expect(await runCli(['grants', 'list', '--paksa'], io())).toBe(EXIT.usage);
      expect(await runCli(['grants', 'hapus'], io())).toBe(EXIT.usage);
      expect(calls).toHaveLength(0);
    });

    it('URL konfigurasi tidak valid: kode 2; http ke host jauh diberi peringatan', async () => {
      expect(await runCli(['whoami'], io({ APIHUB_MANAGEMENT_URL: 'ftp://contoh' }))).toBe(
        EXIT.usage,
      );
      expect(
        await runCli(['whoami'], io({ APIHUB_MANAGEMENT_URL: 'http://user:pass@contoh.test' })),
      ).toBe(EXIT.usage);
      stderr = '';
      await runCli(['whoami'], io({ APIHUB_MANAGEMENT_URL: 'http://management.kampus.test' }));
      expect(stderr).toContain('Peringatan: APIHUB_MANAGEMENT_URL');
    });
  });

  describe('login (Device Authorization Grant, RFC 8628)', () => {
    it('menunggu persetujuan, menghormati slow_down, lalu menyimpan sesi', async () => {
      route('POST', DEVICE_ENDPOINT, () =>
        json({
          device_code: 'kode-perangkat',
          user_code: 'ABCD-EFGH',
          verification_uri: `${ISSUER}/device`,
          verification_uri_complete: `${ISSUER}/device?user_code=ABCD-EFGH`,
          expires_in: 600,
          interval: 5,
        }),
      );
      const replies = [
        json({ error: 'authorization_pending' }, 400),
        json({ error: 'slow_down' }, 400),
        json({
          access_token: accessToken({ sub: 'kc-admin' }),
          token_type: 'Bearer',
          expires_in: 300,
          refresh_token: 'refresh-1',
          refresh_expires_in: 1800,
        }),
      ];
      const pollTimes: number[] = [];
      route('POST', TOKEN_ENDPOINT, () => {
        pollTimes.push(now);
        return replies.shift() ?? json({ error: 'invalid_grant' }, 400);
      });

      expect(await runCli(['login'], io())).toBe(EXIT.ok);
      expect(stderr).toContain(`${ISSUER}/device?user_code=ABCD-EFGH`);
      expect(stderr).toContain('ABCD-EFGH');
      expect(pollTimes.map((time) => (time - START) / 1000)).toEqual([5, 10, 20]);
      const device = calls.find((call) => call.url === DEVICE_ENDPOINT);
      expect(new URLSearchParams(device?.body ?? '').get('client_id')).toBe('apihub-admin-cli');
      const poll = calls.find((call) => call.url === TOKEN_ENDPOINT);
      expect(new URLSearchParams(poll?.body ?? '').get('grant_type')).toBe(
        'urn:ietf:params:oauth:grant-type:device_code',
      );

      const session = await storedSession();
      expect(session).toMatchObject({
        issuer: ISSUER,
        client_id: 'apihub-admin-cli',
        refresh_token: 'refresh-1',
        expires_at: Math.floor(START / 1000) + 20 + 300,
      });
      if (process.platform !== 'win32') expect((await stat(tokenFile)).mode & 0o777).toBe(0o600);
    });

    it('ditolak di browser atau kedaluwarsa: kode 3, tanpa berkas sesi', async () => {
      route('POST', DEVICE_ENDPOINT, () =>
        json({
          device_code: 'd',
          user_code: 'U',
          verification_uri: `${ISSUER}/device`,
          expires_in: 12,
        }),
      );
      route('POST', TOKEN_ENDPOINT, () => json({ error: 'access_denied' }, 400));
      expect(await runCli(['login'], io())).toBe(EXIT.auth);
      expect(stderr).toContain('ditolak');

      route('POST', TOKEN_ENDPOINT, () => json({ error: 'authorization_pending' }, 400));
      stderr = '';
      expect(await runCli(['login'], io())).toBe(EXIT.auth);
      expect(stderr).toContain('kedaluwarsa');
      await expect(stat(tokenFile)).rejects.toThrow();
    });

    it('issuer discovery berbeda dari konfigurasi: ditolak (mix-up)', async () => {
      route('GET', `${ISSUER}/.well-known/openid-configuration`, () =>
        json({ ...DISCOVERY, issuer: 'http://lain.test/realms/x' }),
      );
      expect(await runCli(['login'], io())).toBe(EXIT.auth);
      expect(calls.some((call) => call.url === DEVICE_ENDPOINT)).toBe(false);
    });
  });

  describe('sesi dan Management API', () => {
    it('belum login: kode 3 tanpa memanggil Management API', async () => {
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.auth);
      expect(stderr).toContain('Belum login');
      expect(calls).toHaveLength(0);
    });

    it('grants list memakai Bearer tersimpan dan mencetak JSON', async () => {
      await storeSession();
      route('GET', `${MANAGEMENT}/management/v1/applications/${APPLICATION_ID}/grants`, (call) => {
        expect(call.headers['authorization']).toMatch(/^Bearer /);
        return json({ data: [{ id: GRANT_ID, status: 'active' }] });
      });
      expect(await runCli(['grants', 'list', '--application', APPLICATION_ID], io())).toBe(EXIT.ok);
      expect(JSON.parse(stdout)).toEqual({ data: [{ id: GRANT_ID, status: 'active' }] });
    });

    it('access token hampir habis diperbarui dengan refresh token lalu disimpan', async () => {
      await storeSession({ expires_at: Math.floor(START / 1000) + 10 });
      const fresh = accessToken({ sub: 'kc-admin', fresh: true });
      route('POST', TOKEN_ENDPOINT, (call) => {
        const body = new URLSearchParams(call.body ?? '');
        expect(body.get('grant_type')).toBe('refresh_token');
        expect(body.get('refresh_token')).toBe('refresh-lama');
        return json({
          access_token: fresh,
          token_type: 'bearer',
          expires_in: 300,
          refresh_token: 'refresh-baru',
          refresh_expires_in: 1800,
        });
      });
      route('GET', `${MANAGEMENT}/management/v1/grants/${GRANT_ID}`, (call) => {
        expect(call.headers['authorization']).toBe(`Bearer ${fresh}`);
        return json({ id: GRANT_ID });
      });
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.ok);
      expect(await storedSession()).toMatchObject({
        access_token: fresh,
        refresh_token: 'refresh-baru',
      });
    });

    it('refresh ditolak atau kedaluwarsa: kode 3', async () => {
      await storeSession({ expires_at: Math.floor(START / 1000) - 1 });
      route('POST', TOKEN_ENDPOINT, () => json({ error: 'invalid_grant' }, 400));
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.auth);
      expect(stderr).toContain('invalid_grant');

      await storeSession({
        expires_at: Math.floor(START / 1000) - 1,
        refresh_expires_at: Math.floor(START / 1000) - 1,
      });
      stderr = '';
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.auth);
      expect(stderr).toContain('Sesi berakhir');
    });

    it('sesi milik issuer lain ditolak', async () => {
      await storeSession({ issuer: 'http://lain.test/realms/apihub-portal' });
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.auth);
    });

    it('Problem Details dari server dicetak dengan code dan request_id', async () => {
      await storeSession();
      route('POST', `${MANAGEMENT}/management/v1/grants/${GRANT_ID}/resume`, () =>
        json(
          {
            status: 409,
            code: 'INVALID_TRANSITION',
            detail: 'Grant berstatus active tidak dapat dipulihkan.',
            request_id: 'req-123456',
          },
          409,
        ),
      );
      expect(
        await runCli(['grants', 'resume', GRANT_ID, '--reason', 'Insiden sudah ditangani.'], io()),
      ).toBe(EXIT.failure);
      expect(stderr).toContain(
        'Galat 409 INVALID_TRANSITION: Grant berstatus active tidak dapat dipulihkan. (request_id req-123456)',
      );

      route('GET', `${MANAGEMENT}/management/v1/grants/${GRANT_ID}`, () =>
        json({ code: 'INVALID_TOKEN', detail: 'Token ditolak.' }, 401),
      );
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.auth);
      route(
        'GET',
        `${MANAGEMENT}/management/v1/grants/${GRANT_ID}`,
        () => new Response('gateway down', { status: 502 }),
      );
      stderr = '';
      expect(await runCli(['grants', 'show', GRANT_ID], io())).toBe(EXIT.failure);
      expect(stderr).toContain('HTTP_ERROR');
    });
  });

  describe('grants', () => {
    beforeEach(async () => {
      await storeSession();
    });

    it('aksi memvalidasi argumen secara lokal', async () => {
      expect(
        await runCli(['grants', 'suspend', 'bukan-uuid', '--reason', 'Insiden keamanan.'], io()),
      ).toBe(EXIT.usage);
      expect(await runCli(['grants', 'suspend', GRANT_ID], io())).toBe(EXIT.usage);
      expect(await runCli(['grants', 'suspend', GRANT_ID, '--reason', 'pendek'], io())).toBe(
        EXIT.usage,
      );
      expect(
        await runCli(
          [
            'grants',
            'revoke',
            GRANT_ID,
            '--reason',
            'Insiden keamanan.',
            '--expected-version',
            '-1',
          ],
          io(),
        ),
      ).toBe(EXIT.usage);
      expect(await runCli(['grants', 'list'], io())).toBe(EXIT.usage);
      expect(calls).toHaveLength(0);
    });

    it('suspend mengirim alasan dan expected_version', async () => {
      route('POST', `${MANAGEMENT}/management/v1/grants/${GRANT_ID}/suspend`, (call) => {
        expect(JSON.parse(call.body ?? '{}')).toEqual({
          reason: 'Insiden keamanan aplikasi.',
          expected_version: 3,
        });
        expect(call.headers['content-type']).toBe('application/json');
        return json({ grant: { id: GRANT_ID, status: 'suspended' }, policy_generation: 9 });
      });
      const args = [
        'grants',
        'suspend',
        GRANT_ID,
        '--reason',
        'Insiden keamanan aplikasi.',
        '--expected-version',
        '3',
      ];
      expect(await runCli(args, io())).toBe(EXIT.ok);
      expect(JSON.parse(stdout)).toMatchObject({ policy_generation: 9 });
    });

    it('bootstrap memvalidasi berkas dengan skema kontrak sebelum mengirim', async () => {
      const request = {
        application: {
          slug: 'e2e-consumer',
          name: 'Konsumen uji',
          organization_code: 'TRIN',
          purpose: 'Uji CLI admin dengan data sintetis.',
          owner_email: 'pemilik@example.org',
        },
        environment: 'production',
        product: 'publication-records',
        scopes: ['publication.records.read'],
        resources: { publications: { fields: ['title'] } },
        valid_until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        reason: 'Grant bootstrap uji CLI.',
      };
      files.set('grant.json', JSON.stringify(request));
      files.set('rusak.json', '{');
      files.set('salah.json', JSON.stringify({ ...request, environment: 'staging' }));
      files.set('besar.json', JSON.stringify({ ...request, padding: 'x'.repeat(70_000) }));
      route('POST', `${MANAGEMENT}/management/v1/admin/bootstrap-grants`, (call) => {
        expect(JSON.parse(call.body ?? '{}')).toMatchObject({
          ...request,
          resources: { publications: { fields: ['title'], constraints: [] } },
        });
        return json(
          { grant: { id: GRANT_ID }, access_request_id: APPLICATION_ID, policy_generation: 1 },
          201,
        );
      });

      expect(await runCli(['grants', 'bootstrap'], io())).toBe(EXIT.usage);
      expect(await runCli(['grants', 'bootstrap', '--file', 'rusak.json'], io())).toBe(EXIT.usage);
      expect(await runCli(['grants', 'bootstrap', '--file', 'besar.json'], io())).toBe(EXIT.usage);
      stderr = '';
      expect(await runCli(['grants', 'bootstrap', '--file', 'salah.json'], io())).toBe(EXIT.usage);
      expect(stderr).toContain('environment');
      expect(await runCli(['grants', 'bootstrap', '--file', 'tidak-ada.json'], io())).toBe(
        EXIT.usage,
      );
      expect(calls).toHaveLength(0);
      expect(await runCli(['grants', 'bootstrap', '--file', 'grant.json'], io())).toBe(EXIT.ok);
      expect(JSON.parse(stdout)).toMatchObject({ policy_generation: 1 });
    });
  });

  describe('whoami dan logout', () => {
    it('whoami menampilkan klaim sesi tanpa memanggil jaringan', async () => {
      await storeSession();
      expect(await runCli(['whoami'], io())).toBe(EXIT.ok);
      expect(JSON.parse(stdout)).toMatchObject({
        subject: 'kc-admin',
        email: 'admin@demo.apihub.invalid',
        authorized_party: 'apihub-admin-cli',
        issuer: ISSUER,
      });
      expect(calls).toHaveLength(0);
    });

    it('logout mencabut refresh token lalu menghapus berkas; tetap menghapus bila pencabutan gagal', async () => {
      await storeSession();
      route('POST', REVOKE_ENDPOINT, (call) => {
        expect(new URLSearchParams(call.body ?? '').get('token')).toBe('refresh-lama');
        return new Response(null, { status: 200 });
      });
      expect(await runCli(['logout'], io())).toBe(EXIT.ok);
      expect(stderr).toContain('Sesi dicabut');
      await expect(stat(tokenFile)).rejects.toThrow();

      await storeSession();
      route('POST', REVOKE_ENDPOINT, () => new Response(null, { status: 503 }));
      stderr = '';
      expect(await runCli(['logout'], io())).toBe(EXIT.ok);
      expect(stderr).toContain('pencabutan di server gagal');
      await expect(stat(tokenFile)).rejects.toThrow();

      stderr = '';
      expect(await runCli(['logout'], io())).toBe(EXIT.ok);
      expect(stderr).toContain('Tidak ada sesi');
    });
  });
});
