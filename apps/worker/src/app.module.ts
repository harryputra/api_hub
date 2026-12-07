import { createHttpLoggerOptions } from '@apihub/observability';
import { Module, type DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { WorkerConfig } from './config.js';
import { HealthController } from './health/health.controller.js';
import { WorkerLifecycle } from './lifecycle.js';
import type { WorkerMetrics } from './metrics.js';
import { OutboxRelay } from './outbox/outbox-relay.js';
import { PolicySync } from './policy/policy-sync.js';
import type { WorkerRuntime } from './runtime.js';
import { CONFIG, METRICS, POLICY_REDIS, PRISMA, RUNTIME } from './tokens.js';

export interface WorkerModuleOptions {
  readonly config: WorkerConfig;
  readonly version: string;
  readonly metrics: WorkerMetrics;
  readonly runtime: WorkerRuntime;
  /** Uji memakai `false` agar job dipanggil langsung, tanpa penjadwal. */
  readonly scheduleJobs?: boolean;
}

@Module({})
export class AppModule {
  static register(options: WorkerModuleOptions): DynamicModule {
    const { config, metrics, runtime } = options;
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: createHttpLoggerOptions({
            service: 'worker',
            version: options.version,
            level: config.LOG_LEVEL,
            ignorePaths: ['/api/health'],
          }),
        }),
      ],
      controllers: [HealthController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: METRICS, useValue: metrics },
        { provide: RUNTIME, useValue: runtime },
        { provide: PRISMA, useValue: runtime.prisma },
        { provide: POLICY_REDIS, useValue: runtime.redis },
        OutboxRelay,
        PolicySync,
        ...(options.scheduleJobs === false ? [] : [WorkerLifecycle]),
      ],
    };
  }
}
