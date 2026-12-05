import 'dotenv/config';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';

// Тести працюють з реальним PostgreSQL.
describe('Залишок через адмінку (реальна БД)', () => {
  let app: INestApplication;
  let adminToken = '';
  let categoryId = 0;
  const suffix = Date.now();

  const server = () => app.getHttpServer();

  async function newProduct(stock: number) {
    const res = await request(server())
      .post('/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: `Залишок ${suffix} ${Math.random()}`, priceCents: 100000, stock, categoryId });
    return res.body as { id: number; priceCents: number; stock: number };
  }

  async function stockOf(productId: number) {
    const res = await request(server()).get('/admin/products').set('Authorization', `Bearer ${adminToken}`);
    return res.body.find((p: { id: number }) => p.id === productId).stock as number;
  }

  const adjust = (productId: number, delta: number) =>
    request(server())
      .post(`/admin/products/${productId}/stock`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delta });

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication());
    await app.init();
    const login = await request(server())
      .post('/auth/login')
      .send({ email: 'admin@shop.test', password: 'admin-demo-passphrase-2026' });
    adminToken = login.body.accessToken;
    const cats = await request(server()).get('/categories');
    categoryId = cats.body[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('зміна залишку на дельту оновлює значення', async () => {
    const p = await newProduct(3);
    const res = await adjust(p.id, 2);
    expect(res.status).toBe(201);
    expect(res.body.stock).toBe(5);
    expect(await stockOf(p.id)).toBe(5);
  });

  it('списання, що зробило б залишок від’ємним, відхиляється без зміни', async () => {
    const p = await newProduct(1);
    const res = await adjust(p.id, -2);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(p.id)).toBe(1);
  });

  it('паралельні списання через адмінку не дають від’ємного залишку', async () => {
    const p = await newProduct(3);
    const results = await Promise.all(Array.from({ length: 5 }, () => adjust(p.id, -1)));

    const ok = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(3);
    expect(conflicts).toHaveLength(2);
    expect(Math.min(...ok.map((r) => r.body.stock))).toBe(0);
    expect(await stockOf(p.id)).toBe(0);
  });
});