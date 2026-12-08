import { LECTURER_ID_PATTERN, PUBLICATION_ID_PATTERN } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { base32, Pseudonymizer } from '../src/adapters/pseudonym.js';

describe('base32', () => {
  it.each([
    ['', ''],
    ['f', 'my'],
    ['fo', 'mzxq'],
    ['foo', 'mzxw6'],
    ['foob', 'mzxw6yq'],
    ['fooba', 'mzxw6ytb'],
    ['foobar', 'mzxw6ytboi'],
  ])('vektor RFC 4648 %j', (input, expected) => {
    expect(base32(Buffer.from(input))).toBe(expected);
  });
});

describe('Pseudonymizer (ADR-008)', () => {
  const publication = new Pseudonymizer('pub_', 'uji-kunci-pseudonim-publication-0123456789');
  const lecturer = new Pseudonymizer('lec_', 'uji-kunci-pseudonim-employee-0123456789abcd');

  it('stabil, sesuai pola kontrak, dan berbeda per kunci domain', () => {
    const first = publication.pseudonym('P000001');
    expect(first).toMatch(PUBLICATION_ID_PATTERN);
    expect(publication.pseudonym('P000001')).toBe(first);
    expect(publication.pseudonym('P000002')).not.toBe(first);
    expect(lecturer.pseudonym('SYN-L0001')).toMatch(LECTURER_ID_PATTERN);
    expect(
      new Pseudonymizer('pub_', 'kunci-lain-0123456789abcdefghijklmnop').pseudonym('P000001'),
    ).not.toBe(first);
  });
});
