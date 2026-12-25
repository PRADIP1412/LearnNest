import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { validate } from '../src/middlewares/validate.js';
import { errorHandler } from '../src/middlewares/errorHandler.js';
import { sendSuccess } from '../src/utils/response.js';

const CLIENT_URL = 'http://localhost:5173';

describe('API foundation', () => {
  const app = createApp({ clientUrl: CLIENT_URL, enableRateLimit: false });

  it('GET /api/v1/health returns standard success envelope', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.meta).toBeNull();
    expect(res.body.data).toMatchObject({
      status: 'ok',
      service: 'learnnest-api',
    });
    expect(res.body.data.todayIst).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('allows CORS for CLIENT_URL and blocks unknown origins', async () => {
    const allowed = await request(app)
      .get('/api/v1/health')
      .set('Origin', CLIENT_URL);
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe(CLIENT_URL);

    const blocked = await request(app)
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com');
    expect(blocked.status).toBe(403);
    expect(blocked.body).toEqual({
      success: false,
      error: {
        code: 'CORS_FORBIDDEN',
        message: 'Origin not allowed by CORS policy',
        fields: null,
      },
    });
  });

  it('returns standard 404 envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.fields).toBeNull();
    expect(res.body.stack).toBeUndefined();
  });

  it('returns 400 INVALID_JSON on malformed JSON body', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{broken');

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('validate middleware rejects invalid fields and passes parsed data', async () => {
    const testApp = express();
    testApp.use(express.json());
    testApp.post(
      '/items',
      validate({
        body: z.object({
          name: z.string().min(2),
          amountPaise: z.number().int().positive(),
        }),
        query: z.object({
          page: z.coerce.number().int().min(1).default(1),
        }),
      }),
      (req, res) => sendSuccess(res, { body: req.body, query: req.validated.query })
    );
    testApp.use(errorHandler);

    const bad = await request(testApp)
      .post('/items?page=0')
      .send({ name: 'a', amountPaise: -5 });

    expect(bad.status).toBe(400);
    expect(bad.body.success).toBe(false);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect(bad.body.error.fields).toHaveProperty('name');
    expect(bad.body.error.fields).toHaveProperty('amountPaise');
    expect(bad.body.error.fields).toHaveProperty('query.page');

    const good = await request(testApp)
      .post('/items?page=2')
      .send({ name: 'Physics', amountPaise: 50000 });

    expect(good.status).toBe(200);
    expect(good.body.data).toEqual({
      body: { name: 'Physics', amountPaise: 50000 },
      query: { page: 2 },
    });
  });
});
