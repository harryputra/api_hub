import { ApiProblem, type ConstraintOperator } from '@apihub/contracts';
import type { HttpConnectionDescriptor, HttpResourceDescriptor } from '@apihub/source-descriptor';
import { decodeCursorState, encodeCursorState, type CursorState } from '../cursor-state.js';
import {
  assertInvalidRatio,
  invalidCursor,
  nowIsoSeconds,
  type EngineObserver,
  type ListRequest,
  type ListResult,
  type ResourceEngine,
} from '../engine.js';
import { declaredOperators, planPredicates, type SourcePredicate } from '../plan.js';
import { readPath, RecordDecoder, type PseudonymProvider } from '../record.js';
import { toSourceValue } from '../values.js';
import type { TokenBucket } from './token-bucket.js';

/**
 * Pengambil JSON yang tahan gangguan (timeout, retry, circuit breaker, bulkhead) milik Data
 * Service. Melempar `ApiProblem` galat hulu; mesin tidak mengenal pustaka resiliensinya.
 */
export type JsonFetcher = (
  url: URL,
  headers: Readonly<Record<string, string>>,
  deadline: number,
) => Promise<{ readonly body: unknown; readonly elapsedMs: number }>;

/** Nama header yang tidak boleh diisi deskriptor: dikelola runtime atau membawa kredensial lain. */
const RESERVED_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'cookie',
  'authorization',
  'accept',
  'x-request-id',
  'traceparent',
]);
const SECRET_VALUE_PATTERN = /^[\x21-\x7e]{1,4096}$/;
const MAX_SOURCE_TOKEN = 200;
/** Sisa anggaran minimum agar request ke sumber masih masuk akal sesudah menunggu token laju. */
const MIN_REMAINING_MS = 100;
const MAX_RATE_WAIT_MS = 1_000;

export interface HttpEngineOptions {
  readonly descriptor: HttpResourceDescriptor;
  readonly connection: HttpConnectionDescriptor;
  readonly fetchJson: JsonFetcher;
  /** Dipakai bersama semua resource pada koneksi yang sama. */
  readonly limiter?: TokenBucket;
  /** Membaca nilai env `SOURCE_*`; `undefined` bila tidak ada. */
  readonly secret: (name: string) => string | undefined;
  readonly pseudonyms: PseudonymProvider;
  readonly observer: EngineObserver;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

function unenforceable(message: string): ApiProblem {
  return new ApiProblem('INTERNAL_ERROR', { cause: new Error(message) });
}

function requireSecret(options: HttpEngineOptions, name: string): string {
  const value = options.secret(name);
  if (value === undefined || !SECRET_VALUE_PATTERN.test(value)) {
    throw new Error(
      `Koneksi ${options.connection.id}: env ${name} kosong atau memuat karakter yang tidak sah.`,
    );
  }
  return value;
}

/**
 * Strategi S2 (ADR-015): REST sumber dibaca lewat deskriptor. Batas dan filter diterjemahkan ke
 * parameter query yang dipetakan deskriptor; operator tanpa pemetaan menggagalkan request alih-alih
 * diabaikan. Paginasi sumber (halaman, offset, kursor) disimpan di status kursor terenkripsi.
 */
export class HttpResourceEngine implements ResourceEngine {
  readonly descriptor: HttpResourceDescriptor;
  private readonly operators: ReadonlyMap<string, ReadonlySet<ConstraintOperator>>;
  private readonly decoder: RecordDecoder;
  private readonly endpoint: URL;
  private readonly authHeaders: Readonly<Record<string, string>>;
  private readonly authQuery: readonly (readonly [string, string])[];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: HttpEngineOptions) {
    const { descriptor, connection } = options;
    this.descriptor = descriptor;
    this.operators = declaredOperators(descriptor);
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.decoder = new RecordDecoder(descriptor, options.pseudonyms, {
      read: readPath,
      context: () => ({}),
    });

    const base = new URL(connection.base_url);
    this.endpoint = new URL(`${connection.base_url.replace(/\/+$/, '')}${descriptor.source.path}`);
    if (this.endpoint.origin !== base.origin) {
      throw new Error(`Deskriptor ${descriptor.id}: path keluar dari origin koneksi.`);
    }

    const headers: Record<string, string> = {};
    const query: [string, string][] = [];
    const { auth } = connection;
    if (auth.type === 'api_key') {
      const value = requireSecret(options, auth.value_env);
      if (auth.in === 'header') {
        if (RESERVED_HEADERS.has(auth.name.toLowerCase())) {
          throw new Error(`Koneksi ${connection.id}: header ${auth.name} dikelola runtime.`);
        }
        headers[auth.name] = value;
      } else {
        query.push([auth.name, value]);
      }
    } else if (auth.type === 'bearer') {
      headers['Authorization'] = `Bearer ${requireSecret(options, auth.token_env)}`;
    }
    this.authHeaders = headers;
    this.authQuery = query;
    this.assertDistinctParameters();
  }

  async list(request: ListRequest): Promise<ListResult> {
    const { descriptor } = this;
    const plan = planPredicates(descriptor, this.operators, request.bounds, (field, value) =>
      toSourceValue(field, value, { kind: 'http' }),
    );
    if (plan.empty) {
      return {
        records: [],
        nextCursor: null,
        pageSize: request.pageSize,
        dataAsOf: nowIsoSeconds(this.now()),
        upstreamMs: 0,
      };
    }

    const state = this.currentState(request);
    const url = new URL(this.endpoint);
    const params = url.searchParams;
    for (const [name, value] of Object.entries(descriptor.source.static_query)) {
      params.set(name, value);
    }
    for (const predicate of plan.predicates) this.applyPredicate(params, predicate);
    const size = this.applyPagination(params, state, request.pageSize);
    for (const [name, value] of this.authQuery) params.set(name, value);

    await this.waitForRateLimit(request.deadline);
    const headers: Record<string, string> = {
      ...this.authHeaders,
      Accept: 'application/json',
      'X-Request-ID': request.requestId,
    };
    if (request.traceparent) headers['traceparent'] = request.traceparent;
    const response = await this.options.fetchJson(url, headers, request.deadline);

    const items = readPath(response.body, descriptor.source.items_path);
    if (!Array.isArray(items) || items.length > size) {
      throw new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Sistem sumber mengembalikan halaman yang tidak sesuai kontrak.',
      });
    }
    const records: Record<string, unknown>[] = [];
    for (const item of items as unknown[]) {
      const decoded = this.decoder.decode(item);
      if (decoded.ok) records.push(decoded.record);
    }
    const invalid = items.length - records.length;
    if (invalid > 0) this.options.observer.invalidRecords(invalid);
    assertInvalidRatio(items.length, invalid);

    const next = this.nextState(state, size, items.length, response.body);
    const nextCursor = next === null ? null : encodeCursorState(next);
    if (next !== null && nextCursor === null) {
      throw new ApiProblem('UPSTREAM_ERROR', { detail: 'Kursor sistem sumber terlalu panjang.' });
    }
    return {
      records,
      nextCursor,
      pageSize: size,
      dataAsOf: nowIsoSeconds(this.now()),
      upstreamMs: response.elapsedMs,
    };
  }

  private currentState(request: ListRequest): CursorState {
    const { pagination } = this.descriptor.source;
    const kind = pagination.type === 'cursor' ? 'token' : pagination.type;
    if (request.cursor === undefined) {
      if (pagination.type === 'page') {
        return { kind: 'page', page: pagination.first_page, size: request.pageSize };
      }
      if (pagination.type === 'offset')
        return { kind: 'offset', offset: 0, size: request.pageSize };
      return { kind: 'token', token: '' };
    }
    const state = decodeCursorState(request.cursor, kind);
    if (state === null) throw invalidCursor();
    if ((state.kind === 'page' || state.kind === 'offset') && state.size > pagination.size_max) {
      throw invalidCursor();
    }
    return state;
  }

  /** Menulis parameter paginasi; mengembalikan ukuran halaman yang diminta ke sumber. */
  private applyPagination(params: URLSearchParams, state: CursorState, requested: number): number {
    const { pagination } = this.descriptor.source;
    switch (pagination.type) {
      case 'page': {
        const page =
          state.kind === 'page' ? state : { page: pagination.first_page, size: requested };
        params.set(pagination.page_param, String(page.page));
        params.set(pagination.size_param, String(page.size));
        return page.size;
      }
      case 'offset': {
        const offset = state.kind === 'offset' ? state : { offset: 0, size: requested };
        params.set(pagination.offset_param, String(offset.offset));
        params.set(pagination.limit_param, String(offset.size));
        return offset.size;
      }
      case 'cursor': {
        if (state.kind === 'token' && state.token !== '') {
          params.set(pagination.cursor_param, state.token);
        }
        params.set(pagination.size_param, String(requested));
        return requested;
      }
    }
  }

  private nextState(
    state: CursorState,
    size: number,
    received: number,
    body: unknown,
  ): CursorState | null {
    const { pagination } = this.descriptor.source;
    if (pagination.type === 'cursor') {
      const token = readPath(body, pagination.next_cursor_path);
      if (token === null || token === undefined || token === '') return null;
      if (typeof token !== 'string' || token.length > MAX_SOURCE_TOKEN) {
        throw new ApiProblem('UPSTREAM_ERROR', { detail: 'Kursor sistem sumber tidak sah.' });
      }
      return { kind: 'token', token };
    }
    // Halaman yang tidak penuh adalah halaman terakhir.
    if (received < size) return null;
    if (state.kind === 'page') return { kind: 'page', page: state.page + 1, size: state.size };
    if (state.kind === 'offset') {
      return { kind: 'offset', offset: state.offset + state.size, size: state.size };
    }
    return null;
  }

  private applyPredicate(params: URLSearchParams, predicate: SourcePredicate): void {
    const mapping = this.descriptor.source.query[predicate.field] ?? {};
    const setOnce = (name: string, value: string) => {
      if (params.has(name)) {
        throw unenforceable(`Parameter sumber ${name} dipakai dua predikat.`);
      }
      params.set(name, value);
    };
    if (predicate.values !== undefined) {
      const single = predicate.values.length === 1 ? mapping.eq : undefined;
      const target = single ?? mapping.in;
      if (!target) throw unenforceable(`Operator in pada ${predicate.field} tidak dipetakan.`);
      const texts = predicate.values.map(String);
      if (single || target.style === 'repeat') {
        if (params.has(target.param)) {
          throw unenforceable(`Parameter sumber ${target.param} dipakai dua predikat.`);
        }
        for (const text of texts) params.append(target.param, text);
      } else {
        // Nilai berkoma akan terbelah di sumber dan melebarkan hasil: gagalkan.
        if (texts.some((text) => text.includes(','))) {
          throw unenforceable(`Nilai ${predicate.field} memuat koma pada parameter gaya comma.`);
        }
        setOnce(target.param, texts.join(','));
      }
    }
    if (predicate.min !== undefined) {
      if (!mapping.gte)
        throw unenforceable(`Operator gte pada ${predicate.field} tidak dipetakan.`);
      setOnce(mapping.gte.param, String(predicate.min));
    }
    if (predicate.max !== undefined) {
      if (!mapping.lte)
        throw unenforceable(`Operator lte pada ${predicate.field} tidak dipetakan.`);
      setOnce(mapping.lte.param, String(predicate.max));
    }
  }

  private async waitForRateLimit(deadline: number): Promise<void> {
    const { limiter } = this.options;
    if (!limiter) return;
    const budget = Math.min(MAX_RATE_WAIT_MS, deadline - this.now() - MIN_REMAINING_MS);
    const waitMs = budget > 0 ? limiter.reserve(budget) : null;
    if (waitMs === null) {
      this.options.observer.call('bulkhead_full', 0);
      throw new ApiProblem('UPSTREAM_UNAVAILABLE', {
        detail: 'Batas laju sistem sumber tercapai.',
        headers: { 'Retry-After': '1' },
      });
    }
    if (waitMs > 0) await this.sleep(waitMs);
  }

  /** Parameter tetap, pemetaan filter, paginasi, dan kunci API tidak boleh memakai nama sama. */
  private assertDistinctParameters(): void {
    const { source } = this.descriptor;
    const owners = new Map<string, string>();
    const claim = (name: string, owner: string, shared = false) => {
      const previous = owners.get(name);
      if (previous !== undefined && !(shared && previous === owner)) {
        throw new Error(
          `Deskriptor ${this.descriptor.id}: parameter ${name} dipakai ${previous} dan ${owner}.`,
        );
      }
      owners.set(name, owner);
    };
    for (const name of Object.keys(source.static_query)) claim(name, 'static_query');
    for (const [field, ops] of Object.entries(source.query)) {
      // eq dan in pada field yang sama boleh berbagi nama parameter (satu yang dipakai per request).
      for (const mapping of Object.values(ops)) {
        if (mapping) claim(mapping.param, `query.${field}`, true);
      }
    }
    const { pagination } = source;
    const paginationParams =
      pagination.type === 'page'
        ? [pagination.page_param, pagination.size_param]
        : pagination.type === 'offset'
          ? [pagination.offset_param, pagination.limit_param]
          : [pagination.cursor_param, pagination.size_param];
    for (const name of paginationParams) claim(name, 'pagination');
    for (const [name] of this.authQuery) claim(name, 'auth');
  }
}
