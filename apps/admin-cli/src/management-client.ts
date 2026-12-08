import { MANAGEMENT_PREFIX } from '@apihub/contracts';
import { ApiError } from './errors.js';
import type { FetchLike } from './oidc.js';

const REQUEST_TIMEOUT_MS = 30_000;

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length === 0) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function toApiError(status: number, data: unknown): ApiError {
  const problem =
    typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const code = typeof problem['code'] === 'string' ? problem['code'] : 'HTTP_ERROR';
  const detail =
    typeof problem['detail'] === 'string'
      ? problem['detail']
      : `Management API menjawab HTTP ${status}.`;
  const requestId = typeof problem['request_id'] === 'string' ? problem['request_id'] : null;
  return new ApiError(status, code, detail, requestId);
}

/** Klien HTTP Management API (`/management/v1`) dengan Bearer dari sesi CLI. */
export class ManagementClient {
  constructor(
    private readonly http: FetchLike,
    private readonly baseUrl: string,
    private readonly accessToken: () => Promise<string>,
  ) {}

  get(path: string): Promise<unknown> {
    return this.call('GET', path);
  }

  post(path: string, body: unknown): Promise<unknown> {
    return this.call('POST', path, body);
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const token = await this.accessToken();
    const response = await this.http(`${this.baseUrl}${MANAGEMENT_PREFIX}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = await readJson(response);
    if (!response.ok) throw toApiError(response.status, data);
    return data;
  }
}
