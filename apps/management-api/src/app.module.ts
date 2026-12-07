import { createHttpLoggerOptions } from '@apihub/observability';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, DiscoveryModule } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AccessPolicyAuditor } from './auth/access-policy.auditor.js';
import { AuthGuard } from './auth/auth.guard.js';
import { IdentityService } from './auth/identity.service.js';
import type { ManagementConfig } from './config.js';
import { GrantsController } from './grants/grants.controller.js';
import { GrantsService } from './grants/grants.service.js';
import { HealthController } from './health/health.controller.js';
import { RuntimeLifecycle } from './lifecycle.js';
import type { ManagementMetrics } from './metrics.js';
import { PolicyPublisher } from './policy/policy-publisher.js';
import type { ManagementRuntime } from './runtime.js';
import { CONFIG, METRICS, POLICY_REDIS, PRISMA, RUNTIME, TOKEN_VERIFIER } from './tokens.js';

export interface ManagementModuleOptions {
  readonly config: ManagementConfig;
  readonly version: string;
  readonly metrics: ManagementMetrics;
  readonly runtime: ManagementRuntime;
}

@Module({})
export class AppModule {
  static register(options: ManagementModuleOptions): DynamicModule {
    const { config, metrics, runtime } = options;
    return {
      module: AppModule,
      imports: [
        DiscoveryModule,
        LoggerModule.forRoot({
          pinoHttp: createHttpLoggerOptions({
            service: 'management-api',
            version: options.version,
            level: config.LOG_LEVEL,
            ignorePaths: ['/api/health'],
          }),
        }),
      ],
      controllers: [HealthController, GrantsController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: METRICS, useValue: metrics },
        { provide: RUNTIME, useValue: runtime },
        { provide: PRISMA, useValue: runtime.prisma },
        { provide: POLICY_REDIS, useValue: runtime.redis },
        { provide: TOKEN_VERIFIER, useValue: runtime.tokenVerifier },
        { provide: APP_GUARD, useClass: AuthGuard },
        IdentityService,
        PolicyPublisher,
        GrantsService,
        AccessPolicyAuditor,
        RuntimeLifecycle,
      ],
    };
  }
}
