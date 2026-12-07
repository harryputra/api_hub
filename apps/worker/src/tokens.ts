/** Token injeksi eksplisit: DI tidak bergantung pada metadata dekorator saat diuji dengan Vitest. */
export const CONFIG = Symbol('apihub.worker.config');
export const METRICS = Symbol('apihub.worker.metrics');
export const RUNTIME = Symbol('apihub.worker.runtime');
export const PRISMA = Symbol('apihub.worker.prisma');
export const POLICY_REDIS = Symbol('apihub.worker.policy-redis');
