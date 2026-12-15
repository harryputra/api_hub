import {
  DATA_ENDPOINTS,
  findProduct,
  findResource,
  pilotEndpointPath,
  type DataEndpointDefinition,
} from '@apihub/contracts';
import { Inject, Injectable, Optional, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import type { PilotSources } from '../pilot/pilot-sources.js';
import { PILOT_SOURCES } from '../tokens.js';
import { DATA_ENDPOINT_METADATA, PILOT_ROUTE_MARKER, PILOT_ROUTE_PATH } from './data-endpoint.js';

/** Kunci metadata jalur yang ditulis dekorator `@Controller` dan `@Get` Nest. */
const NEST_PATH_METADATA = 'path';
const DATA_PREFIX = '/api/v1/';

function normalize(...parts: unknown[]): string {
  const joined = parts
    .filter((part): part is string => typeof part === 'string')
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part.length > 0)
    .join('/');
  return `/${joined}`;
}

/** Pemeriksaan definisi katalog untuk satu rute data; daftar kosong berarti lengkap. */
export function endpointDefinitionProblems(
  endpoint: DataEndpointDefinition,
  path: string,
): string[] {
  const problems: string[] = [];
  if (endpoint.path !== path)
    problems.push(`${endpoint.operationId}: jalur ${path} beda dari katalog.`);
  if (!findProduct(endpoint.product))
    problems.push(`${endpoint.operationId}: produk tidak ada di katalog.`);
  if (!findResource(endpoint.resource))
    problems.push(`${endpoint.operationId}: resource tidak ada di katalog.`);
  if (endpoint.requiredScopes.length === 0)
    problems.push(`${endpoint.operationId}: tanpa scope wajib.`);
  return problems;
}

/**
 * Pemeriksaan endpoint percobaan pilot ADR-015. Produk pilot sengaja tidak ada di katalog; resource
 * yang ada di katalog harus tetap milik produk yang sama agar grant tidak melebar ke produk lain.
 */
export function pilotDefinitionProblems(endpoint: DataEndpointDefinition): string[] {
  const problems: string[] = [];
  const id = endpoint.operationId;
  if (!endpoint.operationId.startsWith('pilot.'))
    problems.push(`${id}: operationId pilot harus berawalan pilot.`);
  if (endpoint.path !== pilotEndpointPath(endpoint.operationId.slice('pilot.'.length)))
    problems.push(`${id}: jalur ${endpoint.path} tidak sesuai id deskriptor.`);
  if (endpoint.product.length === 0) problems.push(`${id}: tanpa produk.`);
  if (endpoint.requiredScopes.length === 0) problems.push(`${id}: tanpa scope wajib.`);
  const catalog = findResource(endpoint.resource);
  if (catalog && catalog.product !== endpoint.product)
    problems.push(`${id}: resource ${endpoint.resource} milik produk katalog lain.`);
  return problems;
}

/**
 * Aturan *fail fast* SDD §5.1: setiap rute di bawah `/api/v1/` wajib memakai `@DataEndpoint` dengan
 * produk, resource, dan scope yang terdaftar di katalog. Pelanggaran membuat aplikasi gagal start.
 */
@Injectable()
export class EndpointMetadataValidator implements OnModuleInit {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
    @Optional() @Inject(PILOT_SOURCES) private readonly pilot?: PilotSources,
  ) {}

  onModuleInit(): void {
    const problems: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const controller = wrapper.metatype;
      if (typeof controller !== 'function') continue;
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        const routePath = Reflect.getMetadata(NEST_PATH_METADATA, handler) as unknown;
        if (routePath === undefined) continue;
        const path = normalize(Reflect.getMetadata(NEST_PATH_METADATA, controller), routePath);
        const operationId = Reflect.getMetadata(DATA_ENDPOINT_METADATA, handler) as unknown;
        if (!`${path}/`.startsWith(DATA_PREFIX)) continue;
        if (operationId === PILOT_ROUTE_MARKER) {
          problems.push(...this.pilotRouteProblems(`${controller.name}.${name}`, path));
          continue;
        }
        const endpoint: DataEndpointDefinition | undefined =
          typeof operationId === 'string'
            ? DATA_ENDPOINTS[operationId as keyof typeof DATA_ENDPOINTS]
            : undefined;
        if (!endpoint) {
          problems.push(`${controller.name}.${name} (${path}) tanpa @DataEndpoint.`);
          continue;
        }
        problems.push(...endpointDefinitionProblems(endpoint, path));
      }
    }
    if (problems.length > 0) {
      throw new Error(`Metadata endpoint data tidak lengkap:\n- ${problems.join('\n- ')}`);
    }
  }

  private pilotRouteProblems(handler: string, path: string): string[] {
    if (path !== PILOT_ROUTE_PATH)
      return [`${handler}: rute pilot ${path} bukan ${PILOT_ROUTE_PATH}.`];
    if (!this.pilot) return [`${handler}: rute pilot terdaftar tanpa sumber pilot.`];
    return this.pilot.endpoints.flatMap((endpoint) => pilotDefinitionProblems(endpoint.definition));
  }
}
