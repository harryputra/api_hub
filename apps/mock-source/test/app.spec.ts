import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { mockSourceConfigSchema } from '../src/config.js';

describe('Mock Source HTTP', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register(
          mockSourceConfigSchema.parse({ HOST: '127.0.0.1', LOG_LEVEL: 'silent', MOCK_SEED: 42 }),
          'test',
        ),
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/health 200', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('GET /publications mengembalikan halaman, next_after, dan as_of', async () => {
    const response = await request(app.getHttpServer())
      .get('/publications?limit=3&units=TRIN')
      .expect(200);
    expect(response.body.items).toHaveLength(3);
    expect(response.body.next_after).toBe(response.body.items[2].id);
    expect(Number.isNaN(Date.parse(response.body.as_of))).toBe(false);
  });

  it('parameter tak dikenal atau diulang ditolak 400 tanpa menggemakan nilai', async () => {
    const unknown = await request(app.getHttpServer())
      .get('/publications?bogus=rahasia')
      .expect(400);
    expect(unknown.body.parameter).toBe('bogus');
    expect(JSON.stringify(unknown.body)).not.toContain('rahasia');
    await request(app.getHttpServer()).get('/publications?units=TRIN&units=TMS').expect(400);
  });

  it('mode internal tidak mendaftarkan rute vendor', async () => {
    await request(app.getHttpServer()).get('/api/v2/publikasi').expect(404);
  });
});
