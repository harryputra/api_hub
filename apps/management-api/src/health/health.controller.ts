import type { PrismaClient } from '@apihub/db';
import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/access-policy.decorator.js';
import { PRISMA } from '../tokens.js';

const DATABASE_CHECK_TIMEOUT_MS = 2_000;

@Controller('api/health')
export class HealthController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * 200 bila PostgreSQL menjawab, selain itu 503 tanpa rincian (SDD §7.2). Redis tidak wajib:
   * kegagalan jalur cepat ditutup outbox, jadi Management API tetap melayani.
   */
  @Get()
  @Public()
  async health(@Res({ passthrough: true }) res: Response): Promise<{ status: string }> {
    if (await this.databaseReady()) return { status: 'ok' };
    res.status(503);
    return { status: 'unavailable' };
  }

  private async databaseReady(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_CHECK_TIMEOUT_MS);
    });
    const query = this.prisma.$queryRaw`SELECT 1`.then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([query, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
