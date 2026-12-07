import {
  ApiProblem,
  catalogFieldNames,
  parseListPublicationsQuery,
  type ListPublicationsQuery,
} from '@apihub/contracts';
import { setAccessLogFields } from '@apihub/observability';
import { resolveProjection } from '@apihub/policy';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccessContext } from '../access/access.service.js';
import { PublicationAdapter } from '../adapters/publication/publication.adapter.js';
import { RecordGuard } from '../guard/record-guard.js';
import { CursorCodec } from '../query/cursor.js';
import { effectiveFilter, publicationClientConstraints } from '../query/effective-filter.js';

/** Anggaran total satu request data (SDD §5.6), di bawah timeout rute gateway 8 detik. */
export const REQUEST_BUDGET_MS = 5_000;
const TRACEPARENT_PATTERN = /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

export interface DataEnvelope {
  readonly data: readonly Record<string, unknown>[];
  readonly meta: {
    readonly page_size: number;
    readonly next_cursor: string | null;
    readonly data_as_of: string;
  };
  readonly request_id: string;
}

/**
 * Kueri mentah dari URL asli. Objek tanpa prototipe: kunci seperti `__proto__` menjadi parameter
 * biasa yang lalu ditolak sebagai tak dikenal. Parameter berulang dikumpulkan agar ditolak validasi.
 */
function rawQuery(req: Request): Record<string, string | string[]> {
  const raw = Object.create(null) as Record<string, string | string[]>;
  for (const [key, value] of new URL(req.originalUrl, 'http://data-service.invalid').searchParams) {
    const existing = raw[key];
    raw[key] =
      existing === undefined
        ? value
        : [...(Array.isArray(existing) ? existing : [existing]), value];
  }
  return raw;
}

function nowIsoSeconds(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

@Injectable()
export class PublicationsService {
  constructor(
    @Inject(PublicationAdapter) private readonly adapter: PublicationAdapter,
    @Inject(RecordGuard) private readonly guard: RecordGuard,
    @Inject(CursorCodec) private readonly cursors: CursorCodec,
  ) {}

  async list(
    context: AccessContext,
    req: Request & { id?: unknown },
    res: Response,
  ): Promise<DataEnvelope> {
    const parsed = parseListPublicationsQuery(rawQuery(req));
    if (!parsed.ok) throw new ApiProblem(parsed.code, { detail: parsed.detail });
    const query: ListPublicationsQuery = parsed.value;
    const requestId = typeof req.id === 'string' ? req.id : '';

    const projection = resolveProjection(
      catalogFieldNames(context.endpoint.resource),
      context.resource.fields,
      query.fields,
    );
    if (!projection.ok) {
      throw new ApiProblem('FIELD_NOT_ENTITLED', {
        detail: `Field berikut di luar hak akses grant: ${projection.notEntitled.join(', ')}.`,
      });
    }

    const binding = `${context.clientId}:${context.endpoint.operationId}`;
    let after: string | undefined;
    if (query.cursor !== undefined) {
      const decoded = this.cursors.decode(query.cursor, binding);
      if (decoded === null) throw new ApiProblem('INVALID_CURSOR');
      after = decoded;
    }

    const filter = effectiveFilter(
      context.resource.constraints,
      publicationClientConstraints(query),
    );
    if (filter.empty) {
      // Irisan kosong: tidak ada record yang boleh dilihat, sumber tidak dipanggil (ADR-013).
      return {
        data: [],
        meta: { page_size: query.pageSize, next_cursor: null, data_as_of: nowIsoSeconds() },
        request_id: requestId,
      };
    }

    const traceparent = req.headers['traceparent'];
    const page = await this.adapter.list({
      bounds: filter.bounds,
      ...(query.type ? { type: query.type } : {}),
      ...(query.updatedSince ? { updatedSince: query.updatedSince } : {}),
      ...(after ? { after } : {}),
      pageSize: query.pageSize,
      requestId,
      ...(typeof traceparent === 'string' && TRACEPARENT_PATTERN.test(traceparent)
        ? { traceparent }
        : {}),
      deadline: context.startedAt + REQUEST_BUDGET_MS,
    });
    setAccessLogFields(res, { upstream_ms: page.upstreamMs });

    const data = this.guard.apply(page.records, context.resource.constraints, projection.fields, {
      clientId: context.clientId,
      resource: context.endpoint.resource,
      requestId,
    });
    return {
      data,
      meta: {
        page_size: query.pageSize,
        next_cursor: page.nextKey === null ? null : this.cursors.encode(page.nextKey, binding),
        data_as_of: page.dataAsOf,
      },
      request_id: requestId,
    };
  }
}
