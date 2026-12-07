import type { PolicyRedis, PrismaClient } from '@apihub/db';
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { POLICY_REDIS, PRISMA } from '../tokens.js';

const CHECK_TIMEOUT_MS = 2_000;

async function withinTimeout(check: Promise<unknown>): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      check.then(
        () => true,
        () => false,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

@Controller('api/health')
export class HealthController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(POLICY_REDIS) private readonly redis: PolicyRedis,
  ) {}

  /** 200 bila PostgreSQL dan Redis menjawab (keduanya wajib untuk outbox relay), selain itu 503. */
  @Get()
  async health(@Res({ passthrough: true }) res: Response): Promise<{ status: string }> {
    const [database, redis] = await Promise.all([
      withinTimeout(this.prisma.$queryRaw`SELECT 1`),
      withinTimeout(this.redis.ping()),
    ]);
    if (database && redis) return { status: 'ok' };
    res.status(503);
    return { status: 'unavailable' };
  }
}
