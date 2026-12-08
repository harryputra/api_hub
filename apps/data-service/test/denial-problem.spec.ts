import { DATA_ENDPOINTS } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { denialProblem } from '../src/access/access.service.js';

const endpoint = DATA_ENDPOINTS.listPublications;

describe('denialProblem', () => {
  it('azp tidak cocok dengan snapshot menjadi 401 INVALID_TOKEN', () => {
    const problem = denialProblem('INVALID_TOKEN', 'azp_mismatch', endpoint);
    expect(problem.status).toBe(401);
    expect(problem.headers['WWW-Authenticate']).toBe('Bearer error="invalid_token"');
  });

  it('scope kurang menyebut scope wajib, bukan alasan internal', () => {
    const fromToken = denialProblem('INSUFFICIENT_SCOPE', 'token_scope_missing', endpoint);
    expect(fromToken.detail).toBe('Token tidak memuat scope publication.records.read.');
    expect(fromToken.headers['WWW-Authenticate']).toContain('insufficient_scope');
    expect(denialProblem('INSUFFICIENT_SCOPE', 'grant_scope_missing', endpoint).detail).toContain(
      'Grant aplikasi',
    );
  });

  it('kode lain memakai detail bawaan katalog', () => {
    const problem = denialProblem('GRANT_INACTIVE', 'grant_suspended', endpoint);
    expect(problem.status).toBe(403);
    expect(problem.detail).not.toContain('suspended');
  });
});
