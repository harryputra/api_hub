import { setTimeout as sleep } from 'node:timers/promises';
import { Controller, Get, HttpException, HttpStatus, Inject, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Dataset } from './dataset.js';
import { DATASET, VENDOR_RANDOM, VENDOR_RATE_LIMITER, VENDOR_SETTINGS } from './tokens.js';
import {
  apiKeyMatches,
  parseVendorQuery,
  pickLatency,
  queryVendor,
  VendorQueryError,
  type LatencySettings,
  type TokenBucket,
  type VendorPage,
  type VendorQuery,
} from './vendor-api.js';

export interface VendorSettings {
  readonly apiKey: string;
  readonly latency: LatencySettings;
}

/**
 * Meniru REST vendor publikasi (pilot ADR-015 S2). Urutan pemeriksaan mengikuti gateway vendor
 * pada umumnya: kunci API, lalu batas laju, lalu latensi backend, lalu validasi kueri. Request
 * tanpa kunci sah tidak memakan kuota, jadi klien yang salah konfigurasi tidak mengganggu uji laju.
 */
@Controller('api/v2/publikasi')
export class VendorPublicationsController {
  constructor(
    @Inject(DATASET) private readonly dataset: Dataset,
    @Inject(VENDOR_SETTINGS) private readonly settings: VendorSettings,
    @Inject(VENDOR_RATE_LIMITER) private readonly rateLimiter: TokenBucket,
    @Inject(VENDOR_RANDOM) private readonly random: () => number,
  ) {}

  @Get()
  async list(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<VendorPage> {
    if (!apiKeyMatches(req.header('x-api-key'), this.settings.apiKey)) {
      throw new HttpException({ pesan: 'Kunci API tidak valid.' }, HttpStatus.UNAUTHORIZED);
    }
    if (!this.rateLimiter.tryTake()) {
      // Header dipasang sebelum melempar; filter galat Nest menulis ke objek respons yang sama.
      res.setHeader('Retry-After', '1');
      throw new HttpException({ pesan: 'Batas laju terlampaui.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const latencyMs = pickLatency(this.random, this.settings.latency);
    if (latencyMs > 0) await sleep(latencyMs);
    return queryVendor(this.dataset.publications, this.parse(req.query));
  }

  private parse(raw: Request['query']): VendorQuery {
    try {
      return parseVendorQuery(raw as Record<string, unknown>);
    } catch (error) {
      if (error instanceof VendorQueryError) {
        throw new HttpException(
          { pesan: error.message, parameter: error.parameter },
          HttpStatus.BAD_REQUEST,
        );
      }
      throw error;
    }
  }
}
