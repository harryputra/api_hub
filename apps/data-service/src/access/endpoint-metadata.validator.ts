import {
  DATA_ENDPOINTS,
  findProduct,
  findResource,
  type DataEndpointDefinition,
} from '@apihub/contracts';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { DATA_ENDPOINT_METADATA } from './data-endpoint.js';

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
 * Aturan *fail fast* SDD §5.1: setiap rute di bawah `/api/v1/` wajib memakai `@DataEndpoint` dengan
 * produk, resource, dan scope yang terdaftar di katalog. Pelanggaran membuat aplikasi gagal start.
 */
@Injectable()
export class EndpointMetadataValidator implements OnModuleInit {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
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
}
