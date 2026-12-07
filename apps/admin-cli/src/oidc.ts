import { z } from 'zod';
import { AuthError } from './errors.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface Clock {
  /** Waktu sekarang dalam milidetik epoch. */
  now(): number;
  sleep(ms: number): Promise<void>;
}

const REQUEST_TIMEOUT_MS = 15_000;
const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';
/** RFC 8628 §3.5: interval bawaan 5 detik, `slow_down` menambah 5 detik. */
const DEFAULT_POLL_INTERVAL_SECONDS = 5;
const SLOW_DOWN_SECONDS = 5;

const discoverySchema = z.object({
  issuer: z.string().min(1),
  token_endpoint: z.url(),
  device_authorization_endpoint: z.url(),
  revocation_endpoint: z.url().optional(),
});

export type OidcEndpoints = z.infer<typeof discoverySchema>;

const deviceAuthorizationSchema = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1),
  verification_uri: z.url(),
  verification_uri_complete: z.url().optional(),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive().optional(),
});

export type DeviceAuthorization = z.infer<typeof deviceAuthorizationSchema>;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z
    .string()
    .refine((value) => value.toLowerCase() === 'bearer', 'token_type harus Bearer'),
  expires_in: z.number().int().positive(),
  refresh_token: z.string().min(1).optional(),
  refresh_expires_in: z.number().int().nonnegative().optional(),
});

export type TokenResponse = z.infer<typeof tokenResponseSchema>;

const oauthErrorSchema = z.object({
  error: z.string().min(1),
  error_description: z.string().optional(),
});

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function formPost(body: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(body).toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  };
}

function oauthError(data: unknown): { error: string; description: string } | null {
  const parsed = oauthErrorSchema.safeParse(data);
  if (!parsed.success) return null;
  return { error: parsed.data.error, description: parsed.data.error_description ?? '' };
}

/**
 * Discovery OIDC realm `apihub-portal`. `issuer` harus sama persis dengan yang dikonfigurasi agar
 * CLI tidak mengirim kode perangkat atau token ke penerbit lain (*mix-up*).
 */
export async function discover(http: FetchLike, issuerUrl: string): Promise<OidcEndpoints> {
  const response = await http(`${issuerUrl}/.well-known/openid-configuration`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new AuthError(`Discovery OIDC gagal (HTTP ${response.status}).`);
  const parsed = discoverySchema.safeParse(await readJson(response));
  if (!parsed.success)
    throw new AuthError('Discovery OIDC tidak memuat endpoint Device Authorization Grant.');
  if (parsed.data.issuer !== issuerUrl) {
    throw new AuthError(`Issuer discovery (${parsed.data.issuer}) berbeda dari APIHUB_ISSUER_URL.`);
  }
  return parsed.data;
}

/** RFC 8628 §3.1–3.2: meminta kode perangkat untuk client publik CLI. */
export async function startDeviceAuthorization(
  http: FetchLike,
  endpoints: OidcEndpoints,
  clientId: string,
): Promise<DeviceAuthorization> {
  const response = await http(
    endpoints.device_authorization_endpoint,
    formPost({ client_id: clientId, scope: 'openid' }),
  );
  const data = await readJson(response);
  if (!response.ok) {
    const failure = oauthError(data);
    throw new AuthError(
      `Device authorization ditolak: ${failure ? failure.error : `HTTP ${response.status}`}.`,
    );
  }
  const parsed = deviceAuthorizationSchema.safeParse(data);
  if (!parsed.success) throw new AuthError('Respons device authorization tidak valid.');
  return parsed.data;
}

/** RFC 8628 §3.4–3.5: polling token sampai pengguna menyetujui, menolak, atau kode kedaluwarsa. */
export async function pollDeviceToken(
  http: FetchLike,
  endpoints: OidcEndpoints,
  clientId: string,
  authorization: DeviceAuthorization,
  clock: Clock,
): Promise<TokenResponse> {
  const deadline = clock.now() + authorization.expires_in * 1000;
  let intervalSeconds = authorization.interval ?? DEFAULT_POLL_INTERVAL_SECONDS;
  for (;;) {
    await clock.sleep(intervalSeconds * 1000);
    if (clock.now() >= deadline) break;
    const response = await http(
      endpoints.token_endpoint,
      formPost({
        grant_type: DEVICE_GRANT_TYPE,
        device_code: authorization.device_code,
        client_id: clientId,
      }),
    );
    const data = await readJson(response);
    if (response.ok) {
      const parsed = tokenResponseSchema.safeParse(data);
      if (!parsed.success) throw new AuthError('Respons token tidak valid.');
      return parsed.data;
    }
    const failure = oauthError(data);
    if (failure?.error === 'authorization_pending') continue;
    if (failure?.error === 'slow_down') {
      intervalSeconds += SLOW_DOWN_SECONDS;
      continue;
    }
    if (failure?.error === 'access_denied') throw new AuthError('Login ditolak di browser.');
    if (failure?.error === 'expired_token') break;
    throw new AuthError(
      `Permintaan token gagal: ${failure ? failure.error : `HTTP ${response.status}`}.`,
    );
  }
  throw new AuthError('Kode perangkat kedaluwarsa sebelum disetujui; jalankan login lagi.');
}

/** Menukar refresh token; `invalid_grant` berarti sesi berakhir dan perlu login ulang. */
export async function refreshTokens(
  http: FetchLike,
  endpoints: OidcEndpoints,
  clientId: string,
  refreshToken: string,
): Promise<TokenResponse> {
  const response = await http(
    endpoints.token_endpoint,
    formPost({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }),
  );
  const data = await readJson(response);
  if (!response.ok) {
    const failure = oauthError(data);
    throw new AuthError(
      `Sesi tidak dapat diperpanjang (${failure ? failure.error : `HTTP ${response.status}`}); jalankan login lagi.`,
    );
  }
  const parsed = tokenResponseSchema.safeParse(data);
  if (!parsed.success) throw new AuthError('Respons token tidak valid.');
  return parsed.data;
}

/** RFC 7009: mencabut refresh token saat logout. `false` bila penyedia tidak mendukungnya. */
export async function revokeToken(
  http: FetchLike,
  endpoints: OidcEndpoints,
  clientId: string,
  token: string,
): Promise<boolean> {
  if (!endpoints.revocation_endpoint) return false;
  const response = await http(
    endpoints.revocation_endpoint,
    formPost({ token, token_type_hint: 'refresh_token', client_id: clientId }),
  );
  if (!response.ok) throw new AuthError(`Pencabutan token gagal (HTTP ${response.status}).`);
  return true;
}
