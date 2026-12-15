import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { mockSourceConfigSchema } from '../src/config.js';
import { VENDOR_CLOCK } from '../src/tokens.js';

const VENDOR_KEY = 'kunci-vendor-uji-0123456789';
const RATE = 3;

describe('Mock Source mode vendor HTTP', () => {
  let app: INestApplication;
  // Jam uji dikendalikan manual agar batas laju tidak bergantung kecepatan mesin CI.
  let now = 0;

  beforeAll(async () => {
    const config = mockSourceConfigSchema.parse({
      HOST: '127.0.0.1',
      LOG_LEVEL: 'silent',
      MOCK_SEED: 42,
      MOCK_MODE: 'vendor',
      VENDOR_API_KEY: VENDOR_KEY,
      VENDOR_RATE_LIMIT_PER_SECOND: RATE,
      VENDOR_LATENCY_MIN_MS: 0,
      VENDOR_LATENCY_MAX_MS: 0,
      VENDOR_LATENCY_SPIKE_PERCENT: 0,
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(config, 'test')],
    })
      .overrideProvider(VENDOR_CLOCK)
      .useValue(() => now)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    // Satu detik berlalu: bucket penuh lagi di awal setiap uji.
    now += 1_000;
  });

  afterAll(async () => {
    await app.close();
  });

  function vendorGet(path: string) {
    return request(app.getHttpServer()).get(path).set('X-Api-Key', VENDOR_KEY);
  }

  it('GET /api/health 200 tanpa kunci; rute internal tidak terdaftar', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
    await vendorGet('/publications').expect(404);
  });

  it('tanpa kunci atau kunci salah: 401 tanpa memakan kuota', async () => {
    for (let index = 0; index < RATE + 2; index += 1) {
      const missing = await request(app.getHttpServer()).get('/api/v2/publikasi').expect(401);
      expect(missing.body).toEqual({ pesan: 'Kunci API tidak valid.' });
    }
    await request(app.getHttpServer())
      .get('/api/v2/publikasi')
      .set('X-Api-Key', `${VENDOR_KEY}x`)
      .expect(401);
    await vendorGet('/api/v2/publikasi').expect(200);
  });

  it('200 dengan kunci: bentuk halaman dan item sesuai deskriptor S2', async () => {
    const response = await vendorGet('/api/v2/publikasi').expect(200);
    expect(response.body).toMatchObject({
      halaman: 1,
      per_halaman: 20,
      total_data: 5_000,
      total_halaman: 250,
    });
    expect(response.body.data).toHaveLength(20);
    expect(Object.keys(response.body.data[0]).sort()).toEqual(
      [
        'diubah_pada',
        'doi',
        'id_publikasi',
        'jenis',
        'judul',
        'nama_terbitan',
        'pengindeks',
        'penulis',
        'tahun',
        'tautan',
        'unit',
      ].sort(),
    );
    expect(response.body.data[0].id_publikasi).toBe('P000001');
    expect(response.body.data[0].diubah_pada).toMatch(/\+07:00$/);

    const filtered = await vendorGet(
      '/api/v2/publikasi?unit=TRIN&jenis=artikel_jurnal&halaman=2&per_halaman=5',
    ).expect(200);
    expect(filtered.body).toMatchObject({ halaman: 2, per_halaman: 5 });
    for (const item of filtered.body.data as { unit: string[]; jenis: string }[]) {
      expect(item.unit).toContain('TRIN');
      expect(item.jenis).toBe('artikel_jurnal');
    }
  });

  it('parameter tak dikenal atau diulang: 400 tanpa menggemakan nilai', async () => {
    const unknown = await vendorGet('/api/v2/publikasi?bogus=rahasia').expect(400);
    expect(unknown.body).toEqual({ pesan: 'Parameter tidak dikenal.', parameter: 'bogus' });
    expect(JSON.stringify(unknown.body)).not.toContain('rahasia');
    const repeated = await vendorGet('/api/v2/publikasi?halaman=1&halaman=2').expect(400);
    expect(repeated.body.parameter).toBe('halaman');
  });

  it('melebihi batas laju: 429 dengan Retry-After 1, pulih setelah satu detik', async () => {
    for (let index = 0; index < RATE; index += 1) {
      await vendorGet('/api/v2/publikasi?per_halaman=1').expect(200);
    }
    const limited = await vendorGet('/api/v2/publikasi?per_halaman=1').expect(429);
    expect(limited.headers['retry-after']).toBe('1');
    expect(limited.body).toEqual({ pesan: 'Batas laju terlampaui.' });
    now += 1_000;
    await vendorGet('/api/v2/publikasi?per_halaman=1').expect(200);
  });
});
