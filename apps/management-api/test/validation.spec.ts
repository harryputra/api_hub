import {
  ApiProblem,
  bootstrapGrantRequestSchema,
  grantActionRequestSchema,
} from '@apihub/contracts';
import { describe, expect, it, vi } from 'vitest';
import { bodyParserErrors } from '../src/http/problem.filter.js';
import { parseBody, parseUuidParameter } from '../src/http/validation.js';

function problemOf(action: () => unknown): ApiProblem {
  try {
    action();
  } catch (error) {
    if (error instanceof ApiProblem) return error;
    throw error;
  }
  throw new Error('Tidak ada galat.');
}

describe('parseBody', () => {
  it('mengembalikan data yang lolos skema', () => {
    expect(
      parseBody(grantActionRequestSchema, { reason: '  Insiden keamanan aplikasi.  ' }),
    ).toEqual({
      reason: 'Insiden keamanan aplikasi.',
    });
  });

  it('INVALID_BODY menyebut jalur field tanpa menyalin nilai kiriman', () => {
    const secret = 'Nilai Rahasia Yang Tidak Boleh Dipantulkan';
    const body = {
      application: {
        slug: secret,
        name: 'Aplikasi uji',
        organization_code: 'TRIN',
        purpose: 'Tujuan uji validasi body.',
        owner_email: 'pemilik@example.org',
      },
      environment: 'sandbox',
      product: 'publication-records',
      scopes: ['publication.records.read'],
      resources: { publications: { fields: ['title'] } },
      valid_until: new Date(Date.now() + 86_400_000).toISOString(),
      reason: 'Alasan uji validasi body.',
      catatan: secret,
    };
    const problem = problemOf(() => parseBody(bootstrapGrantRequestSchema, body));
    expect(problem.code).toBe('INVALID_BODY');
    expect(problem.detail).toContain('application.slug');
    expect(problem.detail).toContain('catatan');
    expect(problem.detail).not.toContain(secret);
  });

  it('membatasi jumlah dan panjang uraian galat', () => {
    const problem = problemOf(() => parseBody(bootstrapGrantRequestSchema, {}));
    expect(problem.detail.length).toBeLessThan(2_000);
    const many = problemOf(() => parseBody(bootstrapGrantRequestSchema, null));
    expect(many.detail).toContain('(body)');
  });
});

describe('parseUuidParameter', () => {
  it('menerima UUID dan menormalkan huruf kecil', () => {
    expect(parseUuidParameter('0193A5F2-7C1E-7B2A-9D4E-5F6A7B8C9D01', 'grantId')).toBe(
      '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d01',
    );
  });

  it.each(['123', '../etc/passwd', '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0g'])(
    'menolak %s',
    (value) => {
      expect(problemOf(() => parseUuidParameter(value, 'grantId')).code).toBe('INVALID_PARAMETER');
    },
  );
});

describe('bodyParserErrors', () => {
  const req = {} as never;
  const res = {} as never;

  it.each([
    ['entity.too.large', 413, 'melebihi batas 64 KB'],
    ['entity.parse.failed', 400, 'bukan JSON'],
    ['charset.unsupported', 415, 'tidak dapat dibaca'],
  ])('%s menjadi INVALID_BODY', (type, status, detail) => {
    const next = vi.fn();
    bodyParserErrors(Object.assign(new Error('body'), { type, status }), req, res, next);
    const forwarded = next.mock.calls[0]?.[0] as ApiProblem;
    expect(forwarded).toBeInstanceOf(ApiProblem);
    expect(forwarded.code).toBe('INVALID_BODY');
    expect(forwarded.detail).toContain(detail);
  });

  it('galat lain diteruskan apa adanya', () => {
    const next = vi.fn();
    const error = new Error('lain');
    bodyParserErrors(error, req, res, next);
    expect(next).toHaveBeenCalledWith(error);
    const serverError = Object.assign(new Error('stream'), {
      type: 'stream.not.readable',
      status: 500,
    });
    bodyParserErrors(serverError, req, res, next);
    expect(next).toHaveBeenLastCalledWith(serverError);
  });
});
