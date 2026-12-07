import { Module, type DynamicModule } from '@nestjs/common';
import { createHttpLoggerOptions } from '@apihub/observability';
import { LoggerModule } from 'nestjs-pino';
import type { MockSourceConfig } from './config.js';
import { generateDataset } from './dataset.js';
import { HealthController } from './health.controller.js';
import { DATASET, PublicationsController } from './publications.controller.js';

@Module({})
export class AppModule {
  static register(config: MockSourceConfig, version: string): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggerModule.forRoot({
          pinoHttp: createHttpLoggerOptions({
            service: 'mock-source',
            version,
            level: config.LOG_LEVEL,
            ignorePaths: ['/api/health'],
          }),
        }),
      ],
      controllers: [HealthController, PublicationsController],
      providers: [{ provide: DATASET, useValue: generateDataset(config.MOCK_SEED) }],
    };
  }
}
