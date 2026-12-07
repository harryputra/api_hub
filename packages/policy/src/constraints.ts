import type { ConstraintOperator } from '@apihub/contracts';

export type Scalar = string | number;

export interface Constraint {
  readonly attribute: string;
  readonly op: ConstraintOperator;
  readonly value: Scalar | readonly Scalar[];
}

/** Batas satu atribut setelah diiris: himpunan nilai yang diizinkan dan/atau rentang. */
export interface AttributeBounds {
  readonly values?: readonly Scalar[];
  readonly min?: Scalar;
  readonly max?: Scalar;
}

export type EffectiveFilter =
  | { readonly empty: true }
  | { readonly empty: false; readonly bounds: Readonly<Record<string, AttributeBounds>> };

export class ConstraintError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConstraintError';
  }
}

function compareScalars(left: Scalar, right: Scalar): number {
  if (typeof left !== typeof right) {
    throw new ConstraintError('Operand batas tidak sejenis.');
  }
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function asScalar(constraint: Constraint): Scalar {
  if (Array.isArray(constraint.value)) {
    throw new ConstraintError(`Operator ${constraint.op} membutuhkan operand skalar.`);
  }
  return constraint.value as Scalar;
}

function asList(constraint: Constraint): readonly Scalar[] {
  if (!Array.isArray(constraint.value)) {
    throw new ConstraintError('Operator in membutuhkan operand larik.');
  }
  return constraint.value as readonly Scalar[];
}

function intersectValues(
  current: readonly Scalar[] | undefined,
  next: readonly Scalar[],
): Scalar[] {
  const unique = [...new Set(next)];
  return current === undefined ? unique : unique.filter((value) => current.includes(value));
}

function withinRange(value: Scalar, bounds: { min?: Scalar; max?: Scalar }): boolean {
  if (bounds.min !== undefined && compareScalars(value, bounds.min) < 0) return false;
  if (bounds.max !== undefined && compareScalars(value, bounds.max) > 0) return false;
  return true;
}

/**
 * Filter efektif = irisan filter client dengan batas grant (ADR-013 lapis kueri). Beberapa batas
 * digabung dengan AND. Untuk atribut larik, irisan himpunan nilai bersifat konservatif: tidak
 * pernah melonggarkan batas grant. Irisan kosong ditandai `empty` agar sumber tidak dipanggil.
 */
export function intersectConstraints(
  ...groups: readonly (readonly Constraint[])[]
): EffectiveFilter {
  const accumulator = new Map<string, { values?: Scalar[]; min?: Scalar; max?: Scalar }>();
  for (const constraint of groups.flat()) {
    const bounds = accumulator.get(constraint.attribute) ?? {};
    switch (constraint.op) {
      case 'eq':
        bounds.values = intersectValues(bounds.values, [asScalar(constraint)]);
        break;
      case 'in':
        bounds.values = intersectValues(bounds.values, asList(constraint));
        break;
      case 'gte': {
        const value = asScalar(constraint);
        bounds.min =
          bounds.min === undefined || compareScalars(value, bounds.min) > 0 ? value : bounds.min;
        break;
      }
      case 'lte': {
        const value = asScalar(constraint);
        bounds.max =
          bounds.max === undefined || compareScalars(value, bounds.max) < 0 ? value : bounds.max;
        break;
      }
    }
    accumulator.set(constraint.attribute, bounds);
  }

  const result: Record<string, AttributeBounds> = {};
  for (const [attribute, bounds] of accumulator) {
    if (
      bounds.min !== undefined &&
      bounds.max !== undefined &&
      compareScalars(bounds.min, bounds.max) > 0
    ) {
      return { empty: true };
    }
    if (bounds.values !== undefined) {
      const values = bounds.values.filter((value) => withinRange(value, bounds));
      if (values.length === 0) return { empty: true };
      result[attribute] = { ...bounds, values };
    } else {
      result[attribute] = bounds;
    }
  }
  return { empty: false, bounds: result };
}

function scalarSatisfies(actual: unknown, constraint: Constraint): boolean {
  if (typeof actual !== 'string' && typeof actual !== 'number') return false;
  switch (constraint.op) {
    case 'eq': {
      const expected = asScalar(constraint);
      return typeof actual === typeof expected && actual === expected;
    }
    case 'in':
      return asList(constraint).some((value) => typeof value === typeof actual && value === actual);
    case 'gte': {
      const expected = asScalar(constraint);
      return typeof actual === typeof expected && actual >= expected;
    }
    case 'lte': {
      const expected = asScalar(constraint);
      return typeof actual === typeof expected && actual <= expected;
    }
  }
}

function arraySatisfies(actual: readonly unknown[], constraint: Constraint): boolean {
  switch (constraint.op) {
    case 'in': {
      const allowed = asList(constraint);
      return actual.some((value) => allowed.includes(value as Scalar));
    }
    case 'eq':
      return actual.includes(asScalar(constraint));
    case 'gte':
    case 'lte':
      // Rentang tidak didefinisikan untuk atribut larik: tolak secara aman.
      return false;
  }
}

/**
 * Constraint Guard (ADR-013 lapis verifikasi): true bila record memenuhi semua batas grant.
 * Atribut batas yang hilang atau bertipe salah dianggap melanggar.
 */
export function recordSatisfies(
  record: Readonly<Record<string, unknown>>,
  constraints: readonly Constraint[],
): boolean {
  return constraints.every((constraint) => {
    if (!Object.hasOwn(record, constraint.attribute)) return false;
    const actual = record[constraint.attribute];
    if (actual === null || actual === undefined) return false;
    return Array.isArray(actual)
      ? arraySatisfies(actual, constraint)
      : scalarSatisfies(actual, constraint);
  });
}
