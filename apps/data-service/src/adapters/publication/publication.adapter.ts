import {
  ApiProblem,
  publicationRecordSchema,
  type PublicationRecord,
  type PublicationType,
} from '@apihub/contracts';
import type { AttributeBounds } from '@apihub/policy';
import { z } from 'zod';
import type { Pseudonymizer } from '../pseudonym.js';
import { sourceProblem, SourceCallError, type ResilientSourceClient } from '../resilient-source.js';

/** Kode jenis sistem sumber (Mock Source; sumber asli [TBD-01]) ke enum kanonik API-01. */
const SOURCE_TYPE_TO_CANONICAL = {
  JOURNAL: 'journal_article',
  PROCEEDING: 'conference_paper',
  BOOK: 'book',
  BOOK_CHAPTER: 'book_chapter',
  PATENT: 'patent',
  OTHER: 'other',
} as const satisfies Record<string, PublicationType>;

const CANONICAL_TO_SOURCE_TYPE = Object.fromEntries(
  Object.entries(SOURCE_TYPE_TO_CANONICAL).map(([source, canonical]) => [canonical, source]),
) as Record<PublicationType, keyof typeof SOURCE_TYPE_TO_CANONICAL>;

const sourceTypes = Object.keys(SOURCE_TYPE_TO_CANONICAL) as [
  keyof typeof SOURCE_TYPE_TO_CANONICAL,
];

// Objek tidak ketat: field baru dari sumber dibuang di sini, sehingga tidak pernah lolos (NT-04).
const sourcePublicationSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().min(1).max(1_000),
  type: z.enum(sourceTypes),
  year: z.number().int(),
  venue: z.string().max(500).nullable(),
  doi: z.string().max(255).nullable(),
  url: z.string().max(2_048).nullable(),
  indexing: z.array(z.string().max(100)).max(50),
  authors: z
    .array(
      z.object({
        name: z.string().min(1).max(300),
        lecturer_id: z.string().min(1).max(128).nullable(),
      }),
    )
    .max(200),
  units: z.array(z.string().max(32)).max(50),
  updated_at: z.string().max(40),
});

const sourcePageSchema = z.object({
  items: z.array(z.unknown()),
  next_after: z.string().min(1).max(128).nullable(),
  as_of: z.string().max(40).optional(),
});

/** Atribut batas yang dapat diterjemahkan adapter ini ke kueri sumber. */
const SUPPORTED_BOUNDS = new Set(['organization_ids', 'publication_year']);
const INVALID_RECORD_RATIO = 0.1;

export interface PublicationListRequest {
  readonly bounds: Readonly<Record<string, AttributeBounds>>;
  readonly type?: PublicationType;
  readonly updatedSince?: string;
  /** Kunci urut sumber terakhir dari kursor. */
  readonly after?: string;
  readonly pageSize: number;
  readonly requestId: string;
  readonly traceparent?: string;
  /** Batas waktu absolut (epoch ms) dari anggaran total request. */
  readonly deadline: number;
}

export interface AdapterPage<T> {
  readonly records: readonly T[];
  readonly nextKey: string | null;
  readonly dataAsOf: string;
  readonly upstreamMs: number;
}

export interface PublicationPseudonyms {
  readonly publication: Pseudonymizer;
  readonly lecturer: Pseudonymizer;
}

function isoSeconds(value: string): string | null {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function joinValues(bounds: AttributeBounds, attribute: string, kind: 'string' | 'number'): string {
  const values = bounds.values ?? [];
  if (!values.every((value) => typeof value === kind)) {
    throw new ApiProblem('INTERNAL_ERROR', {
      cause: new Error(`Tipe batas ${attribute} tidak sesuai.`),
    });
  }
  return values.join(',');
}

/**
 * Adapter Publication mode langsung (SDD §5.6, ADR-014): menerjemahkan filter efektif ke kueri
 * sumber, memvalidasi setiap record, memetakan ke model kanonik dengan identifier pseudonim.
 */
export class PublicationAdapter {
  constructor(
    private readonly client: ResilientSourceClient,
    private readonly baseUrl: string,
    private readonly pseudonyms: PublicationPseudonyms,
    private readonly onInvalidRecords: (count: number) => void,
  ) {}

  async list(request: PublicationListRequest): Promise<AdapterPage<PublicationRecord>> {
    const url = this.sourceUrl(request);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Request-ID': request.requestId,
    };
    if (request.traceparent) headers['traceparent'] = request.traceparent;

    let response: { readonly body: unknown; readonly elapsedMs: number };
    try {
      response = await this.client.getJson(url, headers, request.deadline);
    } catch (error) {
      if (error instanceof SourceCallError) throw sourceProblem(error);
      throw error;
    }

    const page = sourcePageSchema.safeParse(response.body);
    if (!page.success || page.data.items.length > request.pageSize) {
      throw new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Sistem sumber mengembalikan halaman yang tidak sesuai kontrak.',
      });
    }
    const records: PublicationRecord[] = [];
    for (const item of page.data.items) {
      const record = this.toCanonical(item);
      if (record) records.push(record);
    }
    const invalid = page.data.items.length - records.length;
    if (invalid > 0) this.onInvalidRecords(invalid);
    if (invalid > page.data.items.length * INVALID_RECORD_RATIO) {
      throw new ApiProblem('UPSTREAM_ERROR', {
        detail: 'Terlalu banyak record tidak valid dari sistem sumber.',
      });
    }
    const asOf = page.data.as_of === undefined ? null : isoSeconds(page.data.as_of);
    return {
      records,
      nextKey: page.data.next_after,
      dataAsOf: asOf ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      upstreamMs: response.elapsedMs,
    };
  }

  private sourceUrl(request: PublicationListRequest): URL {
    const url = new URL(
      'publications',
      this.baseUrl.endsWith('/') ? this.baseUrl : `${this.baseUrl}/`,
    );
    const params = url.searchParams;
    for (const [attribute, bounds] of Object.entries(request.bounds)) {
      if (!SUPPORTED_BOUNDS.has(attribute)) {
        // Batas grant yang tidak dapat diterapkan di sumber tidak boleh diam-diam diabaikan.
        throw new ApiProblem('INTERNAL_ERROR', {
          cause: new Error(`Atribut batas ${attribute} tidak didukung.`),
        });
      }
      if (attribute === 'organization_ids') {
        if (bounds.min !== undefined || bounds.max !== undefined) {
          throw new ApiProblem('INTERNAL_ERROR', {
            cause: new Error('Batas rentang organization_ids tidak didukung.'),
          });
        }
        if (bounds.values) params.set('units', joinValues(bounds, attribute, 'string'));
      } else {
        if (bounds.values) params.set('years', joinValues(bounds, attribute, 'number'));
        if (bounds.min !== undefined) params.set('year_min', String(bounds.min));
        if (bounds.max !== undefined) params.set('year_max', String(bounds.max));
      }
    }
    if (request.type) params.set('type', CANONICAL_TO_SOURCE_TYPE[request.type]);
    if (request.updatedSince) params.set('updated_since', request.updatedSince);
    if (request.after) params.set('after', request.after);
    params.set('limit', String(request.pageSize));
    return url;
  }

  private toCanonical(item: unknown): PublicationRecord | null {
    const parsed = sourcePublicationSchema.safeParse(item);
    if (!parsed.success) return null;
    const source = parsed.data;
    const updatedAt = isoSeconds(source.updated_at);
    if (updatedAt === null) return null;
    const candidate = {
      publication_id: this.pseudonyms.publication.pseudonym(source.id),
      title: source.title,
      publication_type: SOURCE_TYPE_TO_CANONICAL[source.type],
      publication_year: source.year,
      venue_name: source.venue,
      doi: source.doi,
      url: source.url,
      indexing: source.indexing,
      authors: source.authors.map((author) => ({
        display_name: author.name,
        lecturer_id:
          author.lecturer_id === null
            ? null
            : this.pseudonyms.lecturer.pseudonym(author.lecturer_id),
        is_internal: author.lecturer_id !== null,
      })),
      organization_ids: source.units,
      updated_at: updatedAt,
    };
    const checked = publicationRecordSchema.safeParse(candidate);
    return checked.success ? checked.data : null;
  }
}
