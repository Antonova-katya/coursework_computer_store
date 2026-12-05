import 'dotenv/config';
import { withSeenPrices } from './helpers';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';

// Перевірки виправлень: політика пароля, захист від перебору, ключ ідемпотентності між користувачами,
// валідація категорії, гонка «скасування проти зміни статусу», екранування LIKE.
describe('Безпека і цілісність (реальна БД)', () => {
  let app: INestApplication;
  let adminToken = '';
  let categoryId = 0;
  const uniq = (tag: string) => `${tag}${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const server = () => app.getHttpServer();

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication());
    await app.init();
    const login = await request(server())
      .post('/auth/login')
      .send({ email: 'admin@shop.test', password: 'admin-demo-passphrase-2026' });
    adminToken = login.body.accessToken;
    categoryId = (await request(server()).get('/categories')).body[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function register(password: string) {
    return request(server()).post('/auth/register').send({ email: `${uniq('pw')}@test.io`, password });
  }

  async function customer() {
    const res = await register('customer-passphrase-2026');
    return res.body.accessToken as string;
  }

  async function product(stock: number, title = uniq('Товар')) {
    const res = await request(server())
      .post('/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title, priceCents: 50000, stock, categoryId });
    return res.body as { id: number; stock: number };
  }
  
  const checkout = async (token: string, body: unknown, key?: string) => {
    const r = request(server()).post('/orders/checkout').set('Authorization', `Bearer ${token}`);
    if (key) r.set('Idempotency-Key', key);
    return r.send((await withSeenPrices(app, body)) as object);
  };
  // ---------- Політика пароля (Д.3.9) ----------

  it('пароль коротший за 15 символів відхиляється (400)', async () => {
    expect((await register('a'.repeat(14))).status).toBe(400);
  });

  it('пароль 15 і 64 символи приймаються (201)', async () => {
    expect((await register('a'.repeat(15))).status).toBe(201);
    expect((await register('b'.repeat(64))).status).toBe(201);
  });

  it('пароль довший за 64 символи відхиляється (400)', async () => {
    expect((await register('c'.repeat(65))).status).toBe(400);
  });

  it('64 кириличні символи (128 байтів) відхиляються, щоб bcrypt не обрізав пароль мовчки', async () => {
    const res = await register('я'.repeat(64));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PASSWORD_TOO_LONG');
  });

  // ---------- Захист від перебору ----------

  it('після 10 невдалих спроб вхід блокується (429), навіть з правильним паролем', async () => {
    const email = `${uniq('bf')}@test.io`;
    await request(server()).post('/auth/register').send({ email, password: 'correct-passphrase-2026' });
    for (let i = 0; i < 10; i++) {
      const r = await request(server()).post('/auth/login').send({ email, password: 'wrong-passphrase-x' });
      expect(r.status).toBe(401);
    }
    const blocked = await request(server()).post('/auth/login').send({ email, password: 'correct-passphrase-2026' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('TOO_MANY_ATTEMPTS');
  });

  // ---------- Ключ ідемпотентності між користувачами ----------

  it('чужий ключ ідемпотентності дає 409 і не повертає чуже замовлення', async () => {
    const a = await customer();
    const b = await customer();
    const p = await product(5);
    const key = uniq('shared-key');
    const first = await checkout(a, { items: [{ productId: p.id, qty: 1 }] }, key);
    expect(first.status).toBe(201);
    const other = await checkout(b, { items: [{ productId: p.id, qty: 1 }] }, key);
    expect(other.status).toBe(409);
    expect(other.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
    expect(other.body.id).toBeUndefined();
  });

  // ---------- Валідація категорії ----------

  it('створення товару з неіснуючою категорією відхиляється (400), а не 500', async () => {
    const res = await request(server())
      .post('/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: uniq('Без категорії'), priceCents: 100, stock: 1, categoryId: 999999 });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.[0]?.field).toBe('categoryId');
  });

  // ---------- Гонка: скасування проти зміни статусу адміном ----------

  it('паралельні скасування і «оплачено» дають узгоджений стан: статус і залишок разом', async () => {
    const buyer = await customer();
    const p = await product(3);
    const order = await checkout(buyer, { items: [{ productId: p.id, qty: 1 }] });
    expect(order.status).toBe(201);
    const id = order.body.id;

    const [cancel, paid] = await Promise.all([
      request(server()).post(`/orders/${id}/cancel`).set('Authorization', `Bearer ${buyer}`),
      request(server())
        .patch(`/admin/orders/${id}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'paid' }),
    ]);
    
    // Рівно одна з двох операцій має пройти, інша отримує 409
    const statuses = [cancel.status, paid.status];
    expect(statuses.filter((s) => s < 300)).toHaveLength(1);
    expect(statuses).toContain(409);

    const read = await request(server()).get(`/orders/${id}`).set('Authorization', `Bearer ${buyer}`);
    const stock = (await request(server()).get('/admin/products').set('Authorization', `Bearer ${adminToken}`))
      .body.find((x: { id: number }) => x.id === p.id).stock;
    if (read.body.status === 'cancelled') {
      expect(stock).toBe(3); // залишок повернуто
    } else {
      expect(read.body.status).toBe('paid');
      expect(stock).toBe(2); // залишок не повертався
    }
  });

  // ---------- Пошук: символи LIKE ----------

  it('пошук зі символом _ знаходить лише точний збіг, а не «будь-який символ»', async () => {
    const n = uniq('n');
    await product(1, `Тест ${n}_c`);
    await product(1, `Тест ${n}xc`);
    const res = await request(server()).get('/products').query({ q: `${n}_c` });
    const titles: string[] = res.body.items.map((i: { title: string }) => i.title);
    expect(titles).toEqual([`Тест ${n}_c`]);
  });

  it('ключ ідемпотентності довший за 64 символи відхиляється (400)', async () => {
    const token = await customer();
    const p = await product(5);
    const res = await request(app.getHttpServer())
      .post('/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', 'k'.repeat(65))
      .send((await withSeenPrices(app, { items: [{ productId: p.id, qty: 1 }] })) as object);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_INVALID');
    const after = await request(app.getHttpServer())
      .get(`/products/${p.id}`);
    expect(after.body.stock).toBe(5);
  });

});
