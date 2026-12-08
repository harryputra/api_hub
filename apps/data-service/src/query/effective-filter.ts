import { ApiProblem, type ListPublicationsQuery } from '@apihub/contracts';
import {
  ConstraintError,
  intersectConstraints,
  type Constraint,
  type EffectiveFilter,
} from '@apihub/policy';

/** Filter client API-01 dalam bentuk batasan yang sama dengan batas baris grant. */
export function publicationClientConstraints(query: ListPublicationsQuery): Constraint[] {
  const constraints: Constraint[] = [];
  if (query.organizationIds !== undefined) {
    constraints.push({ attribute: 'organization_ids', op: 'in', value: query.organizationIds });
  }
  if (query.yearFrom !== undefined) {
    constraints.push({ attribute: 'publication_year', op: 'gte', value: query.yearFrom });
  }
  if (query.yearTo !== undefined) {
    constraints.push({ attribute: 'publication_year', op: 'lte', value: query.yearTo });
  }
  return constraints;
}

/**
 * Filter efektif ADR-013 = irisan batas grant dan filter client. Batas grant yang tidak dapat
 * diiris adalah galat data kebijakan: request gagal 500 alih-alih mengabaikan batas.
 */
export function effectiveFilter(
  grantConstraints: readonly Constraint[],
  clientConstraints: readonly Constraint[],
): EffectiveFilter {
  try {
    return intersectConstraints(grantConstraints, clientConstraints);
  } catch (error) {
    if (error instanceof ConstraintError) {
      throw new ApiProblem('INTERNAL_ERROR', { cause: error });
    }
    throw error;
  }
}
