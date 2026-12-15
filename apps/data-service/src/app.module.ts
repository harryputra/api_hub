import { createHttpLoggerOptions } from '@apihub/observability';
import { Module, type DynamicModule } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { DataAccessService } from './access/access.service.js';
import { EndpointMetadataValidator } from './access/endpoint-metadata.validator.js';
import { PublicationAdapter } from './adapters/publication/publication.adapter.js';
import { Pseudonymizer } from './adapters/pseudonym.js';
import {
  ResilientSourceClient,
  type ResilienceSettings,
  DEFAULT_RESILIENCE,
} from './adapters/resilient-source.js';
import { TokenVerifier } from './auth/token-verifier.js';
import type { DataServiceConfig } from './config.js';
import type { DataServiceDependencies } from './dependencies.js';
import { RecordGuard } from './guard/record-guard.js';
import { HealthController } from './health/health.controller.js';
import { RuntimeLifecycle } from './lifecycle.js';
import { policyObserver, sourceObserver, type DataServiceMetrics } from './metrics.js';
import { PilotController } from './pilot/pilot.controller.js';
import type { PilotSources } from './pilot/pilot-sources.js';
import { PilotService } from './pilot/pilot.service.js';
import { PolicyResolver } from './policy/policy-resolver.js';
import { PublicationsController } from './publications/publications.controller.js';
import { PublicationsService } from './publications/publications.service.js';
import { CursorCodec } from './query/cursor.js';
import { RateLimiter } from './quota/rate-limiter.js';
import {
  CONFIG,
  METRICS,
  PILOT_SOURCES,
  PUBLICATION_SOURCE,
  READINESS_PROBES,
  RUNTIME_RESOURCES,
} from './tokens.js';

export interface DataServiceModuleOptions {
  readonly config: DataServiceConfig;
  readonly version: string;
  readonly metrics: DataServiceMetrics;
  readonly dependencies: DataServiceDependencies;
  /** Hanya untuk uji resiliensi; produksi memakai nilai bawaan SDD §5.6. */
  readonly resilience?: ResilienceSettings;
  /** Endpoint percobaan pilot ADR-015; hanya bila `SOURCE_DESCRIPTORS_DIR` diisi. */
  readonly pilot?: PilotSources;
}

@Module({})
export class AppModule {
  static register(options: DataServiceModuleOptions): DynamicModule {
    const { config, metrics, dependencies } = options;
    const publicationSource = new ResilientSourceClient(
      sourceObserver(metrics, 'publication'),
      options.resilience ?? DEFAULT_RESILIENCE,
    );
    return {
      module: AppModule,
      imports: [
        DiscoveryModule,
        LoggerModule.forRoot({
          pinoHttp: createHttpLoggerOptions({
            service: 'data-service',
            version: options.version,
            level: config.LOG_LEVEL,
            ignorePaths: ['/api/health'],
          }),
        }),
      ],
      controllers: [
        HealthController,
        PublicationsController,
        ...(options.pilot ? [PilotController] : []),
      ],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: METRICS, useValue: metrics },
        { provide: RUNTIME_RESOURCES, useValue: dependencies },
        {
          provide: READINESS_PROBES,
          useValue: [...dependencies.readiness, jwksProbe(dependencies)],
        },
        { provide: PUBLICATION_SOURCE, useValue: publicationSource },
        {
          provide: TokenVerifier,
          useValue: new TokenVerifier(
            dependencies.tokenKeys.getKey,
            config.TOKEN_ISSUER,
            config.TOKEN_AUDIENCE,
          ),
        },
        {
          provide: PolicyResolver,
          useValue: new PolicyResolver(dependencies.policyStore, policyObserver(metrics)),
        },
        { provide: RateLimiter, useValue: new RateLimiter(dependencies.quotaCounter) },
        {
          provide: CursorCodec,
          useValue: new CursorCodec(config.CURSOR_HMAC_KEY, config.CURSOR_HMAC_KEY_PREVIOUS),
        },
        {
          provide: RecordGuard,
          useValue: new RecordGuard(dependencies.securityEvents, (resource, count) =>
            metrics.constraintViolations.inc({ resource }, count),
          ),
        },
        {
          provide: PublicationAdapter,
          useValue: new PublicationAdapter(
            publicationSource,
            config.PUBLICATION_SOURCE_URL,
            {
              publication: new Pseudonymizer('pub_', config.PSEUDONYM_KEY_PUBLICATION),
              lecturer: new Pseudonymizer('lec_', config.PSEUDONYM_KEY_EMPLOYEE),
            },
            (count) => metrics.invalidRecords.inc({ adapter: 'publication' }, count),
          ),
        },
        ...(options.pilot
          ? [{ provide: PILOT_SOURCES, useValue: options.pilot }, PilotService]
          : []),
        DataAccessService,
        PublicationsService,
        EndpointMetadataValidator,
        RuntimeLifecycle,
      ],
    };
  }
}

function jwksProbe(dependencies: DataServiceDependencies) {
  return { name: 'jwks', check: () => Promise.resolve(dependencies.tokenKeys.isLoaded()) };
}
