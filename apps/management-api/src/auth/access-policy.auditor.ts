import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { AccessPolicy } from './access-policy.decorator.js';

/** Kunci metadata jalur yang ditulis dekorator rute Nest (`@Get`, `@Post`, ...). */
const NEST_PATH_METADATA = 'path';

/**
 * Tolak secara default (SDD §8.2 aturan 1): setiap handler rute wajib mendeklarasikan
 * `@Public`, `@Authenticated`, atau `@RequireRoles`. Pelanggaran membuat aplikasi gagal start.
 */
@Injectable()
export class AccessPolicyAuditor implements OnModuleInit {
  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  onModuleInit(): void {
    const missing: string[] = [];
    for (const wrapper of this.discovery.getControllers()) {
      const controller = wrapper.metatype;
      if (typeof controller !== 'function') continue;
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name];
        if (typeof handler !== 'function') continue;
        if (Reflect.getMetadata(NEST_PATH_METADATA, handler) === undefined) continue;
        if (!this.reflector.getAllAndOverride(AccessPolicy, [handler, controller])) {
          missing.push(`${controller.name}.${name}`);
        }
      }
    }
    if (missing.length > 0) {
      throw new Error(
        `Endpoint tanpa kebijakan otorisasi (tolak secara default):\n- ${missing.join('\n- ')}`,
      );
    }
  }
}
