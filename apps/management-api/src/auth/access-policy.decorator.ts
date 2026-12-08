import { Reflector } from '@nestjs/core';
import type { GlobalRole } from './principal.js';

/**
 * Kebijakan otorisasi per endpoint (SDD §8.2 aturan 1, tolak secara default). Endpoint tanpa
 * deklarasi membuat aplikasi gagal start (`AccessPolicyAuditor`).
 * - `public`: tanpa token (hanya health).
 * - `authenticated`: pengguna terdaftar; peran dan kepemilikan diperiksa di lapisan layanan.
 * - `roles`: pengguna harus memegang salah satu peran global.
 */
export type AccessPolicyDefinition =
  | { readonly kind: 'public' }
  | { readonly kind: 'authenticated' }
  | { readonly kind: 'roles'; readonly roles: readonly GlobalRole[] };

export const AccessPolicy = Reflector.createDecorator<AccessPolicyDefinition>();

export const Public = () => AccessPolicy({ kind: 'public' });
export const Authenticated = () => AccessPolicy({ kind: 'authenticated' });
export const RequireRoles = (...roles: GlobalRole[]) => AccessPolicy({ kind: 'roles', roles });
