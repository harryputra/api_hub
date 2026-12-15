/** Token injeksi Nest. Semua dependensi I/O disuntikkan agar uji dapat memakai pengganti di memori. */
export const CONFIG = Symbol('CONFIG');
export const TOKEN_KEYS = Symbol('TOKEN_KEYS');
export const POLICY_STORE = Symbol('POLICY_STORE');
export const QUOTA_COUNTER = Symbol('QUOTA_COUNTER');
export const SECURITY_EVENTS = Symbol('SECURITY_EVENTS');
export const PUBLICATION_SOURCE = Symbol('PUBLICATION_SOURCE');
export const READINESS_PROBES = Symbol('READINESS_PROBES');
export const METRICS = Symbol('METRICS');
export const RUNTIME_RESOURCES = Symbol('RUNTIME_RESOURCES');
export const PILOT_SOURCES = Symbol('PILOT_SOURCES');
