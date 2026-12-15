import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createLogger, loadConfig } from '@apihub/observability';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { dataServiceConfigSchema } from './config.js';
import { configureHttp } from './http/configure.js';
import { createDataServiceMetrics } from './metrics.js';
import { loadPilotSources } from './pilot/pilot-runtime.js';
import { createRuntime } from './runtime.js';

const config = loadConfig(dataServiceConfigSchema);
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string;
};
const metrics = createDataServiceMetrics();
const runtimeLogger = createLogger({ service: 'data-service', version, level: config.LOG_LEVEL });
const dependencies = createRuntime(config, metrics, runtimeLogger);
const pilot = config.SOURCE_DESCRIPTORS_DIR
  ? loadPilotSources({
      directory: config.SOURCE_DESCRIPTORS_DIR,
      config,
      metrics,
      logger: runtimeLogger,
      env: process.env,
    })
  : undefined;

const app = await NestFactory.create<NestExpressApplication>(
  AppModule.register({ config, version, metrics, dependencies, ...(pilot ? { pilot } : {}) }),
  { bufferLogs: true, bodyParser: false },
);
app.useLogger(app.get(Logger));
configureHttp(app, metrics, config.PROBLEM_TYPE_BASE_URL);
app.enableShutdownHooks();
await app.listen(config.PORT, config.HOST);
