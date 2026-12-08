import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createLogger } from '@apihub/observability';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { loadManagementConfig } from './config.js';
import { configureHttp } from './http/configure.js';
import { createManagementMetrics } from './metrics.js';
import { createRuntime } from './runtime.js';

const config = loadManagementConfig();
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string;
};
const metrics = createManagementMetrics();
const runtimeLogger = createLogger({ service: 'management-api', version, level: config.LOG_LEVEL });
const runtime = createRuntime(config, metrics, runtimeLogger);

const app = await NestFactory.create<NestExpressApplication>(
  AppModule.register({ config, version, metrics, runtime }),
  { bufferLogs: true, bodyParser: false },
);
app.useLogger(app.get(Logger));
configureHttp(app, metrics, config.PROBLEM_TYPE_BASE_URL);
app.enableShutdownHooks();
await app.listen(config.PORT, config.HOST);
