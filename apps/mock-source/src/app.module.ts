import { performance } from 'node:perf_hooks';
import { Module, type DynamicModule, type Provider } from '@nestjs/common';
import { createHttpLoggerOptions } from '@apihub/observability';
import { LoggerModule } from 'nestjs-pino';
import type { MockSourceConfig } from './config.js';
import { createRandom, generateDataset } from './dataset.js';
import { HealthController } from './health.controller.js';
import { PublicationsController } from './publications.controller.js';
import {
  DATASET,
  VENDOR_CLOCK,
  VENDOR_RANDOM,
  VENDOR_RATE_LIMITER,
  VENDOR_SETTINGS,
} from './tokens.js';
import { TokenBucket, type Clock } from './vendor-api.js';
import {
  VendorPublicationsController,
  type VendorSettings,
} from './vendor-publications.controller.js';

@Module({})
export class AppModule {
  static register(config: MockSourceConfig, version: string): DynamicModule {
    const vendor = config.MOCK_MODE === 'vendor';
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
      controllers: [
        HealthController,
        vendor ? VendorPublicationsController : PublicationsController,
      ],
      providers: [
        { provide: DATASET, useValue: generateDataset(config.MOCK_SEED) },
        ...(vendor ? AppModule.vendorProviders(config) : []),
      ],
    };
  }

  private static vendorProviders(config: MockSourceConfig): Provider[] {
    const apiKey = config.VENDOR_API_KEY;
    // Skema config sudah mewajibkannya; pemeriksaan ini menjaga pemanggil yang melewati loadConfig.
    if (apiKey === undefined) throw new Error('VENDOR_API_KEY wajib diisi bila MOCK_MODE=vendor.');
    const settings: VendorSettings = {
      apiKey,
      latency: {
        minMs: config.VENDOR_LATENCY_MIN_MS,
        maxMs: config.VENDOR_LATENCY_MAX_MS,
        spikePercent: config.VENDOR_LATENCY_SPIKE_PERCENT,
      },
    };
    const rate = config.VENDOR_RATE_LIMIT_PER_SECOND;
    return [
      { provide: VENDOR_SETTINGS, useValue: settings },
      // Jam monoton: perubahan jam dinding (NTP) tidak boleh mengisi atau menguras token.
      { provide: VENDOR_CLOCK, useValue: (() => performance.now()) satisfies Clock },
      // Berbenih agar pola latensi dapat diulang antar-run pilot saat strategi dibandingkan.
      { provide: VENDOR_RANDOM, useFactory: () => createRandom(config.MOCK_SEED) },
      {
        provide: VENDOR_RATE_LIMITER,
        useFactory: (clock: Clock) => new TokenBucket(rate, rate, clock),
        inject: [VENDOR_CLOCK],
      },
    ];
  }
}
