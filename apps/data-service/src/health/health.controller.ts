import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Response } from 'express';
import { READINESS_PROBES } from '../tokens.js';
import type { ReadinessProbe } from './readiness.js';

@Controller('api/health')
export class HealthController {
  constructor(@Inject(READINESS_PROBES) private readonly probes: readonly ReadinessProbe[]) {}

  /** 200 bila semua dependensi wajib siap, selain itu 503 tanpa rincian (SDD §7.2). */
  @Get()
  async health(@Res({ passthrough: true }) res: Response): Promise<{ status: string }> {
    const results = await Promise.all(this.probes.map((probe) => probe.check().catch(() => false)));
    if (results.every(Boolean)) return { status: 'ok' };
    res.status(503);
    return { status: 'unavailable' };
  }
}
