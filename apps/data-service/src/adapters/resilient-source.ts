import { ApiProblem } from '@apihub/contracts';
import CircuitBreaker from 'opossum';

/** Parameter resiliensi bawaan adapter (SDD §5.6), dapat diatur per adapter. */
export interface ResilienceSettings {
  readonly callTimeoutMs: number;
  readonly retryMinRemainingMs: number;
  readonly retryJitterMs: readonly [number, number];
  readonly errorThresholdPercentage: number;
  readonly volumeThreshold: number;
  readonly rollingWindowMs: number;
  readonly resetTimeoutMs: number;
  readonly maxConcurrent: number;
  readonly maxBodyBytes: number;
}

export const DEFAULT_RESILIENCE: ResilienceSettings = {
  callTimeoutMs: 3_000,
  retryMinRemainingMs: 1_000,
  retryJitterMs: [100, 300],
  errorThresholdPercentage: 50,
  volumeThreshold: 20,
  rollingWindowMs: 10_000,
  resetTimeoutMs: 30_000,
  maxConcurrent: 20,
  maxBodyBytes: 5 * 1024 * 1024,
};

export type SourceFailureKind =
  'timeout' | 'network' | 'http_status' | 'invalid_body' | 'circuit_open' | 'bulkhead_full';

export class SourceCallError extends Error {
  constructor(
    readonly kind: SourceFailureKind,
    readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(`Panggilan sumber gagal: ${kind}${status ? ` ${status}` : ''}`, options);
    this.name = 'SourceCallError';
  }
}

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface SourceObserver {
  call(outcome: 'success' | SourceFailureKind, elapsedMs: number): void;
  circuit(state: CircuitState): void;
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

function isTimeout(error: unknown): boolean {
  return (
    error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')
  );
}

async function callOnce(
  url: URL,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
  maxBodyBytes: number,
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { headers, signal, redirect: 'error' });
  } catch (error) {
    throw new SourceCallError(isTimeout(error) ? 'timeout' : 'network', undefined, {
      cause: error,
    });
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new SourceCallError('http_status', response.status);
  }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > maxBodyBytes) {
    await response.body?.cancel();
    throw new SourceCallError('invalid_body');
  }
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    throw new SourceCallError(isTimeout(error) ? 'timeout' : 'network', undefined, {
      cause: error,
    });
  }
  if (text.length > maxBodyBytes) throw new SourceCallError('invalid_body');
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SourceCallError('invalid_body', undefined, { cause: error });
  }
}

function breakerFailure(error: unknown): SourceCallError {
  if (error instanceof SourceCallError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EOPENBREAKER')
    return new SourceCallError('circuit_open', undefined, { cause: error });
  if (code === 'ESEMLOCKED')
    return new SourceCallError('bulkhead_full', undefined, { cause: error });
  return new SourceCallError('network', undefined, { cause: error });
}

function retryable(failure: SourceCallError): boolean {
  if (failure.kind === 'network') return true;
  return failure.kind === 'http_status' && RETRYABLE_STATUS.has(failure.status ?? 0);
}

/** Pemetaan kegagalan sumber ke katalog galat (SDD §5.1 ketergantungan keluar, RS-03). */
export function sourceProblem(failure: SourceCallError): ApiProblem {
  switch (failure.kind) {
    case 'timeout':
      return new ApiProblem('UPSTREAM_TIMEOUT', { cause: failure });
    case 'circuit_open':
    case 'network':
      return new ApiProblem('UPSTREAM_UNAVAILABLE', {
        headers: { 'Retry-After': '30' },
        cause: failure,
      });
    case 'bulkhead_full':
      return new ApiProblem('UPSTREAM_UNAVAILABLE', {
        headers: { 'Retry-After': '1' },
        cause: failure,
      });
    case 'http_status':
    case 'invalid_body':
      return new ApiProblem('UPSTREAM_ERROR', { cause: failure });
  }
}

/**
 * Klien HTTP sumber dengan timeout per panggilan, anggaran total, satu retry berjitter, circuit
 * breaker, dan bulkhead tanpa antrean. Satu instance per adapter agar sumber lambat tidak
 * menghabiskan kapasitas adapter lain.
 */
export class ResilientSourceClient {
  private readonly breaker: CircuitBreaker<
    [URL, Readonly<Record<string, string>>, number, number],
    unknown
  >;

  constructor(
    private readonly observer: SourceObserver,
    private readonly settings: ResilienceSettings = DEFAULT_RESILIENCE,
    private readonly random: () => number = Math.random,
  ) {
    this.breaker = new CircuitBreaker(callOnce, {
      timeout: false,
      errorThresholdPercentage: settings.errorThresholdPercentage,
      volumeThreshold: settings.volumeThreshold,
      rollingCountTimeout: settings.rollingWindowMs,
      rollingCountBuckets: 10,
      resetTimeout: settings.resetTimeoutMs,
      capacity: settings.maxConcurrent,
      // 4xx dari sumber berarti kueri adapter salah, bukan sumber sakit: tidak membuka circuit.
      errorFilter: (error: unknown) =>
        error instanceof SourceCallError &&
        error.kind === 'http_status' &&
        (error.status ?? 500) < 500,
    });
    this.breaker.on('open', () => observer.circuit('open'));
    this.breaker.on('halfOpen', () => observer.circuit('half_open'));
    this.breaker.on('close', () => observer.circuit('closed'));
    observer.circuit('closed');
  }

  /** Mengambil JSON dari sumber dalam batas `deadline` (epoch ms); melempar `SourceCallError`. */
  async getJson(
    url: URL,
    headers: Readonly<Record<string, string>>,
    deadline: number,
  ): Promise<{ readonly body: unknown; readonly elapsedMs: number }> {
    const started = Date.now();
    for (let attempt = 1; ; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new SourceCallError('timeout');
      const attemptStarted = Date.now();
      try {
        const body = await this.breaker.fire(
          url,
          headers,
          Math.min(this.settings.callTimeoutMs, remaining),
          this.settings.maxBodyBytes,
        );
        this.observer.call('success', Date.now() - attemptStarted);
        return { body, elapsedMs: Date.now() - started };
      } catch (error) {
        const failure = breakerFailure(error);
        this.observer.call(failure.kind, Date.now() - attemptStarted);
        const [minJitter, maxJitter] = this.settings.retryJitterMs;
        const jitter = minJitter + Math.floor(this.random() * (maxJitter - minJitter + 1));
        if (
          attempt === 1 &&
          retryable(failure) &&
          deadline - Date.now() - jitter > this.settings.retryMinRemainingMs
        ) {
          await new Promise((resolve) => setTimeout(resolve, jitter));
          continue;
        }
        throw failure;
      }
    }
  }

  shutdown(): void {
    this.breaker.shutdown();
  }
}
