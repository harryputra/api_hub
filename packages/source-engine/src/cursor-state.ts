/**
 * Isi kursor mesin sebelum dienkripsi `CursorCodec` Data Service (ADR-007). Isinya identifier
 * alami sumber, sehingga hanya boleh keluar dalam bentuk terenkripsi dan terikat client.
 */
export type CursorState =
  | { readonly kind: 'key'; readonly key: readonly (string | number)[] }
  | { readonly kind: 'page'; readonly page: number; readonly size: number }
  | { readonly kind: 'offset'; readonly offset: number; readonly size: number }
  | { readonly kind: 'token'; readonly token: string };

/** Batas `CursorCodec` untuk teks kunci urut. */
export const MAX_CURSOR_STATE_LENGTH = 256;
const MAX_POSITION = 10_000_000;

function isPosition(value: unknown, min: number): value is number {
  return (
    Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= MAX_POSITION
  );
}

/** `null` bila status terlalu panjang untuk kursor (misalnya kunci urut sangat panjang). */
export function encodeCursorState(state: CursorState): string | null {
  let payload: Record<string, unknown>;
  switch (state.kind) {
    case 'key':
      payload = { k: state.key };
      break;
    case 'page':
      payload = { p: state.page, s: state.size };
      break;
    case 'offset':
      payload = { o: state.offset, s: state.size };
      break;
    case 'token':
      payload = { t: state.token };
      break;
  }
  const text = JSON.stringify(payload);
  return text.length <= MAX_CURSOR_STATE_LENGTH ? text : null;
}

/** Status kursor yang sah dan sejenis dengan `expected`, atau `null`. */
export function decodeCursorState(text: string, expected: CursorState['kind']): CursorState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const value = parsed as Record<string, unknown>;
  const keys = Object.keys(value).sort().join(',');
  switch (expected) {
    case 'key': {
      const key = value['k'];
      if (keys !== 'k' || !Array.isArray(key) || key.length < 1 || key.length > 3) return null;
      const items = key as unknown[];
      const valid = items.every(
        (item) =>
          (typeof item === 'string' && item.length <= MAX_CURSOR_STATE_LENGTH) ||
          (typeof item === 'number' && Number.isFinite(item)),
      );
      return valid ? { kind: 'key', key: items as (string | number)[] } : null;
    }
    case 'page':
      return keys === 'p,s' && isPosition(value['p'], 0) && isPosition(value['s'], 1)
        ? { kind: 'page', page: value['p'], size: value['s'] }
        : null;
    case 'offset':
      return keys === 'o,s' && isPosition(value['o'], 0) && isPosition(value['s'], 1)
        ? { kind: 'offset', offset: value['o'], size: value['s'] }
        : null;
    case 'token': {
      const token = value['t'];
      return keys === 't' && typeof token === 'string' && token.length > 0
        ? { kind: 'token', token }
        : null;
    }
  }
}
