/** Token injeksi eksplisit: DI tidak bergantung pada metadata dekorator saat diuji dengan Vitest. */
export const CONFIG = Symbol('apihub.management.config');
export const PRISMA = Symbol('apihub.management.prisma');
export const POLICY_REDIS = Symbol('apihub.management.policy-redis');
export const METRICS = Symbol('apihub.management.metrics');
export const TOKEN_VERIFIER = Symbol('apihub.management.token-verifier');
export const RUNTIME = Symbol('apihub.management.runtime');
