import { ApiProblem, type ConstraintOperator } from '@apihub/contracts';
import type { AttributeBounds, Scalar } from '@apihub/policy';
import type { FieldDescriptor, ResourceDescriptor } from '@apihub/source-descriptor';

/** Predikat untuk sumber: nilai sudah dikonversi ke representasi sumber. */
export interface SourcePredicate {
  readonly field: string;
  /** Kolom SQL atau jalur JSON dari deskriptor. */
  readonly source: string;
  readonly values?: readonly SourceValue[];
  readonly min?: SourceValue;
  readonly max?: SourceValue;
}

export type SourceValue = string | number | boolean;

export type PredicatePlan =
  | { readonly empty: true }
  | { readonly empty: false; readonly predicates: readonly SourcePredicate[] };

/** Operator yang dideklarasikan deskriptor per field, gabungan bagian `bounds` dan `filters`. */
export function declaredOperators(
  descriptor: ResourceDescriptor,
): ReadonlyMap<string, ReadonlySet<ConstraintOperator>> {
  const result = new Map<string, Set<ConstraintOperator>>();
  for (const access of [
    ...Object.values(descriptor.bounds),
    ...Object.values(descriptor.filters),
  ]) {
    const ops = result.get(access.field) ?? new Set<ConstraintOperator>();
    for (const op of access.ops) ops.add(op);
    result.set(access.field, ops);
  }
  return result;
}

function unenforceable(message: string): ApiProblem {
  // Batas yang tidak dapat diterapkan di sumber tidak boleh diam-diam diabaikan (ADR-013).
  return new ApiProblem('INTERNAL_ERROR', { cause: new Error(message) });
}

/**
 * Filter efektif (irisan batas grant dan filter client, kunci = nama field) menjadi predikat sumber.
 * Nilai daftar tanpa padanan di sumber dibuang (mempersempit hasil); daftar yang menjadi kosong
 * berarti tidak ada record yang boleh dilihat. Batas rentang tanpa padanan, atribut di luar
 * deskriptor, atau operator yang tidak dideklarasikan menggagalkan request (500).
 */
export function planPredicates(
  descriptor: ResourceDescriptor,
  operators: ReadonlyMap<string, ReadonlySet<ConstraintOperator>>,
  bounds: Readonly<Record<string, AttributeBounds>>,
  convert: (field: FieldDescriptor, value: Scalar) => SourceValue | undefined,
): PredicatePlan {
  const predicates: SourcePredicate[] = [];
  for (const [attribute, bound] of Object.entries(bounds)) {
    const field = Object.hasOwn(descriptor.fields, attribute)
      ? descriptor.fields[attribute]
      : undefined;
    const ops = operators.get(attribute);
    if (!field || !ops) {
      throw unenforceable(`Atribut batas ${attribute} tidak didukung deskriptor ${descriptor.id}.`);
    }
    let values: SourceValue[] | undefined;
    if (bound.values !== undefined) {
      const single = bound.values.length === 1 && ops.has('eq');
      if (!single && !ops.has('in')) {
        throw unenforceable(`Operator in pada ${attribute} tidak didukung ${descriptor.id}.`);
      }
      values = [];
      for (const value of bound.values) {
        const converted = convert(field, value);
        if (converted !== undefined && !values.includes(converted)) values.push(converted);
      }
      if (values.length === 0) return { empty: true };
    }
    let min: SourceValue | undefined;
    if (bound.min !== undefined) {
      if (!ops.has('gte')) {
        throw unenforceable(`Operator gte pada ${attribute} tidak didukung ${descriptor.id}.`);
      }
      min = convert(field, bound.min);
      if (min === undefined)
        throw unenforceable(`Batas bawah ${attribute} tidak dapat dikonversi.`);
    }
    let max: SourceValue | undefined;
    if (bound.max !== undefined) {
      if (!ops.has('lte')) {
        throw unenforceable(`Operator lte pada ${attribute} tidak didukung ${descriptor.id}.`);
      }
      max = convert(field, bound.max);
      if (max === undefined) throw unenforceable(`Batas atas ${attribute} tidak dapat dikonversi.`);
    }
    predicates.push({
      field: attribute,
      source: field.source,
      ...(values ? { values } : {}),
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    });
  }
  return { empty: false, predicates };
}
