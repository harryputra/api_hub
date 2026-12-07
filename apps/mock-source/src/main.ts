import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { loadConfig } from '@apihub/observability';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { mockSourceConfigSchema } from './config.js';

const config = loadConfig(mockSourceConfigSchema);
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string;
};
const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config, version), {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));
app.set('x-powered-by', false);
app.enableShutdownHooks();
await app.listen(config.PORT, config.HOST);
