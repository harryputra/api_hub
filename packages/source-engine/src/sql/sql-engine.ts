import { ApiProblem, type ConstraintOperator } from '@apihub/contracts';
import type { SqlConnectionDescriptor, SqlResourceDescriptor } from '@apihub/source-descriptor';
import { Bulkhead, BulkheadFullError } from '../bulkhead.js';
import { decodeCursorState, encodeCursorState } from '../cursor-state.js';
import {
  assertInvalidRatio,
  invalidCursor,
  nowIsoSeconds,
  type CallOutcome,
  type EngineObserver,
  type ListRequest,
  type ListResult,
  type ResourceEngine,
} from '../engine.js';
import { declaredOperators, planPredicates } from '../plan.js';
import { RecordDecoder, sqlDecodeContext, type PseudonymProvider } from '../record.js';
import { toSourceValue } from '../values.js';
import { buildSelect } from './builder.js';
import { columnProblems, type ColumnInfo } from './columns.js';
import { SqlSourceError, type SqlDriver } from './driver.js';

/** Sisa anggaran yang disisihkan untuk memetakan hasil dan menulis respons. */
const SAFETY_MARGIN_MS = 50;
/** Batas waktu dibulatkan ke kelipatan 100 ms: jumlah varian teks SQL/prepared statement kecil. */
const TIMEOUT_STEP_MS = 100;
const SCHEMA_FAILURE_RETRY_MS = 30_000;
const UNAVAILABLE_RETRY_MS = 5_000;

interface LoadedSchema {
  readonly columns: ReadonlyMap<string, ColumnInfo>;
  readonly decoder: RecordDecoder;
}

export interface SqlEngineOptions {
  readonly descriptor: SqlResourceDescriptor;
  readonly connection: SqlConnectionDescriptor;
  readonly driver: SqlDriver;
  readonly bulkhead: Bulkhead;
  readonly pseudonyms: PseudonymProvider;
  readonly observer: EngineObserver;
  readonly now?: () => number;
}

export function sqlProblem(error: unknown): ApiProblem {
  if (error instanceof ApiProblem) return error;
  if (error instanceof BulkheadFullError) {
    return new ApiProblem('UPSTREAM_UNAVAILABLE', {
      headers: { 'Retry-After': '1' },
      cause: error,
    });
  }
  if (error instanceof SqlSourceError) {
    switch (error.kind) {
      case 'timeout':
        return new ApiProblem('UPSTREAM_TIMEOUT', { cause: error });
      case 'unavailable':
        return new ApiProblem('UPSTREAM_UNAVAILABLE', {
          headers: { 'Retry-After': '30' },
          cause: error,
        });
      case 'schema':
      case 'error':
        return new ApiProblem('UPSTREAM_ERROR', { cause: error });
    }
  }
  return new ApiProblem('INTERNAL_ERROR', { cause: error });
}

function outcomeOf(error: unknown): CallOutcome {
  if (error instanceof BulkheadFullError) return 'bulkhead_full';
  if (error instanceof SqlSourceError)
    return error.kind === 'unavailable' ? 'unavailable' : error.kind;
  return 'error';
}

/**
 * Strategi S3/S4 (ADR-015): SQL generik ke view integrasi atau tabel. Kolom dicocokkan dengan
 * katalog sumber sebelum kueri pertama dan setiap kali sumber melaporkan galat skema; kueri
 * memakai keyset `page_size + 1`, batas waktu sisi server per kueri, dan bulkhead per koneksi.
 */
export class SqlResourceEngine implements ResourceEngine {
  readonly descriptor: SqlResourceDescriptor;
  private readonly operators: ReadonlyMap<string, ReadonlySet<ConstraintOperator>>;
  private readonly columns: readonly string[];
  private readonly keyColumns: readonly string[];
  private readonly now: () => number;
  private schema: LoadedSchema | null = null;
  private failure: { readonly until: number; readonly problem: ApiProblem } | null = null;
  private loading: Promise<LoadedSchema> | null = null;

  constructor(private readonly options: SqlEngineOptions) {
    this.descriptor = options.descriptor;
    this.operators = declaredOperators(options.descriptor);
    this.now = options.now ?? Date.now;
    const fields = options.descriptor.fields;
    this.keyColumns = options.descriptor.key.map((name) => {
      const field = fields[name];
      if (!field)
        throw new Error(`Deskriptor ${options.descriptor.id}: kunci ${name} tanpa field.`);
      return field.source;
    });
    this.columns = [
      ...new Set([...this.keyColumns, ...Object.values(fields).map((field) => field.source)]),
    ];
  }

  async list(request: ListRequest): Promise<ListResult> {
    const { descriptor, driver } = this.options;
    const schema = await this.ensureSchema();
    const plan = planPredicates(descriptor, this.operators, request.bounds, (field, value) =>
      toSourceValue(field, value, {
        kind: 'sql',
        dialect: driver.dialect.kind,
        column: schema.columns.get(field.source)?.kind ?? 'other',
        timeZone: driver.timeZone,
      }),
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

    let after: readonly (string | number)[] | undefined;
    if (request.cursor !== undefined) {
      const state = decodeCursorState(request.cursor, 'key');
      if (state?.kind !== 'key' || state.key.length !== this.keyColumns.length) {
        throw invalidCursor();
      }
      after = state.key;
    }

    const timeoutMs = this.timeoutFor(request.deadline);
    const statement = buildSelect(driver.dialect, {
      ...(descriptor.source.schema ? { schema: descriptor.source.schema } : {}),
      relation: descriptor.source.relation,
      columns: this.columns,
      where: descriptor.source.where,
      predicates: plan.predicates,
      keyColumns: this.keyColumns,
      ...(after ? { after } : {}),
      limit: request.pageSize + 1,
      timeoutMs,
    });

    const started = this.now();
    let rows: readonly Record<string, unknown>[];
    let release: (() => void) | undefined;
    try {
      release = await this.options.bulkhead.acquire(request.deadline);
      rows = await driver.select(statement, timeoutMs);
      this.options.observer.call('success', this.now() - started);
    } catch (error) {
      this.options.observer.call(outcomeOf(error), this.now() - started);
      if (error instanceof SqlSourceError && error.kind === 'schema') this.schema = null;
      throw sqlProblem(error);
    } finally {
      release?.();
    }
    const upstreamMs = this.now() - started;

    const page = rows.slice(0, request.pageSize);
    const records: Record<string, unknown>[] = [];
    for (const row of page) {
      const decoded = schema.decoder.decode(row);
      if (decoded.ok) records.push(decoded.record);
    }
    const invalid = page.length - records.length;
    if (invalid > 0) this.options.observer.invalidRecords(invalid);
    assertInvalidRatio(page.length, invalid);

    const last = page[page.length - 1];
    return {
      records,
      nextCursor: rows.length > request.pageSize && last ? this.cursorAfter(last) : null,
      pageSize: request.pageSize,
      dataAsOf: nowIsoSeconds(this.now()),
      upstreamMs,
    };
  }

  /** Kolom relasi sumber yang sedang dipakai; untuk uji dan pemeriksa drift. */
  async describe(): Promise<ReadonlyMap<string, ColumnInfo>> {
    return (await this.ensureSchema()).columns;
  }

  private cursorAfter(row: Record<string, unknown>): string {
    const key = this.keyColumns.map((column) => row[column]);
    if (!key.every((value) => typeof value === 'string' || typeof value === 'number')) {
      throw new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Kunci urut sistem sumber kosong atau tidak sah.',
      });
    }
    const encoded = encodeCursorState({ kind: 'key', key: key as (string | number)[] });
    if (encoded === null) {
      throw new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Kunci urut sistem sumber terlalu panjang.',
      });
    }
    return encoded;
  }

  private timeoutFor(deadline: number): number {
    const configured =
      this.options.descriptor.limits.statement_timeout_ms ??
      this.options.connection.statement_timeout_ms;
    const remaining = deadline - this.now() - SAFETY_MARGIN_MS;
    const bounded = Math.floor(Math.min(configured, remaining) / TIMEOUT_STEP_MS) * TIMEOUT_STEP_MS;
    if (bounded < TIMEOUT_STEP_MS) throw new ApiProblem('UPSTREAM_TIMEOUT');
    return bounded;
  }

  private async ensureSchema(): Promise<LoadedSchema> {
    if (this.schema) return this.schema;
    if (this.failure && this.now() < this.failure.until) throw this.failure.problem;
    this.loading ??= this.loadSchema().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async loadSchema(): Promise<LoadedSchema> {
    const { descriptor, driver } = this.options;
    let columns: ReadonlyMap<string, ColumnInfo>;
    try {
      columns = await driver.columns(descriptor.source.schema, descriptor.source.relation);
    } catch (error) {
      const problem = sqlProblem(error);
      const unavailable = error instanceof SqlSourceError && error.kind === 'unavailable';
      this.failure = {
        until: this.now() + (unavailable ? UNAVAILABLE_RETRY_MS : SCHEMA_FAILURE_RETRY_MS),
        problem,
      };
      throw problem;
    }
    const problems = columnProblems(descriptor, columns);
    if (problems.length > 0) {
      const problem = new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Skema sistem sumber tidak sesuai deskriptor.',
        cause: new Error(`${descriptor.id}: ${problems.join(' ')}`),
      });
      this.failure = { until: this.now() + SCHEMA_FAILURE_RETRY_MS, problem };
      throw problem;
    }
    const decoder = new RecordDecoder(descriptor, this.options.pseudonyms, {
      read: (row, source) =>
        Object.hasOwn(row as object, source) ? (row as Record<string, unknown>)[source] : undefined,
      context: sqlDecodeContext(columns, driver.timeZone),
    });
    this.failure = null;
    this.schema = { columns, decoder };
    return this.schema;
  }
}
