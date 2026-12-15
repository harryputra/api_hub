import { ApiProblem } from '@apihub/contracts';
import { setAccessLogFields } from '@apihub/observability';
import { resolveProjection } from '@apihub/policy';
import { parseResourceQuery } from '@apihub/source-engine';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccessContext } from '../access/access.service.js';
import { RecordGuard } from '../guard/record-guard.js';
import { CursorCodec } from '../query/cursor.js';
import { effectiveFilter } from '../query/effective-filter.js';
import {
  nowIsoSeconds,
  rawQuery,
  REQUEST_BUDGET_MS,
  requestIdOf,
  traceparentOf,
  type DataEnvelope,
} from '../query/request.js';
import { PILOT_SOURCES } from '../tokens.js';
import type { PilotEndpoint, PilotSources } from './pilot-sources.js';

/**
 * Endpoint percobaan pilot ADR-015: rantai yang sama dengan API-01 (filter efektif ADR-013, kursor
 * terikat client dan operasi, Constraint Guard, proyeksi grant), dengan mesin deklaratif sebagai
 * pengganti adapter tulisan tangan.
 */
@Injectable()
export class PilotService implements OnApplicationShutdown {
  constructor(
    @Inject(PILOT_SOURCES) private readonly sources: PilotSources,
    @Inject(RecordGuard) private readonly guard: RecordGuard,
    @Inject(CursorCodec) private readonly cursors: CursorCodec,
  ) {}

  /** Endpoint yang dilayani; id tak dikenal dijawab sama dengan rute tak dikenal. */
  endpoint(descriptorId: string): PilotEndpoint {
    const endpoint = this.sources.get(descriptorId);
    if (!endpoint) throw new ApiProblem('NOT_FOUND');
    return endpoint;
  }

  async list(
    context: AccessContext,
    endpoint: PilotEndpoint,
    req: Request & { id?: unknown },
    res: Response,
  ): Promise<DataEnvelope> {
    const parsed = parseResourceQuery(
      endpoint.engine.descriptor,
      endpoint.parameters,
      rawQuery(req),
      endpoint.outputFields,
    );
    if (!parsed.ok) throw new ApiProblem(parsed.code, { detail: parsed.detail });
    const query = parsed.value;
    const requestId = requestIdOf(req);

    const projection = resolveProjection(
      endpoint.outputFields,
      context.resource.fields,
      query.fields,
    );
    if (!projection.ok) {
      throw new ApiProblem('FIELD_NOT_ENTITLED', {
        detail: `Field berikut di luar hak akses grant: ${projection.notEntitled.join(', ')}.`,
      });
    }

    const binding = `${context.clientId}:${context.endpoint.operationId}`;
    let cursor: string | undefined;
    if (query.cursor !== undefined) {
      const decoded = this.cursors.decode(query.cursor, binding);
      if (decoded === null) throw new ApiProblem('INVALID_CURSOR');
      cursor = decoded;
    }

    const filter = effectiveFilter(context.resource.constraints, query.constraints);
    if (filter.empty) {
      // Irisan kosong: tidak ada record yang boleh dilihat, sumber tidak dipanggil (ADR-013).
      return {
        data: [],
        meta: { page_size: query.pageSize, next_cursor: null, data_as_of: nowIsoSeconds() },
        request_id: requestId,
      };
    }

    const page = await endpoint.engine.list({
      bounds: filter.bounds,
      ...(cursor === undefined ? {} : { cursor }),
      pageSize: query.pageSize,
      deadline: context.startedAt + REQUEST_BUDGET_MS,
      requestId,
      ...traceparentOf(req),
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
        page_size: page.pageSize,
        next_cursor:
          page.nextCursor === null ? null : this.cursors.encode(page.nextCursor, binding),
        data_as_of: page.dataAsOf,
      },
      request_id: requestId,
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.sources.close();
  }
}
