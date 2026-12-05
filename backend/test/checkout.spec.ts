import 'dotenv/config';
import { withSeenPrices } from './helpers';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';

// Тести працюють з реальним PostgreSQL.
describe('Оформлення замовлення (реальна БД)', () => {
  let app: INestApplication;
  let adminToken = '';
  let categoryId = 0;
  const suffix = Date.now();

  const server = () => app.getHttpServer();

  async function newProduct(stock: number) {
    const res = await request(server())
      .post('/admin/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: `Тест ${suffix} ${stock} ${Math.random()}`, priceCents: 100000, stock, categoryId });
    return res.body as { id: number; priceCents: number; stock: number };
  }

  async function newCustomer(tag: string) {
    const res = await request(server())
      .post('/auth/register')
      .send({ email: `${tag}${suffix}${Math.floor(Math.random() * 1e6)}@test.io`, password: 'secret-passphrase-2026' });
    return res.body.accessToken as string;
  }

  async function stockOf(productId: number) {
    const res = await request(server()).get('/admin/products').set('Authorization', `Bearer ${adminToken}`);
    return res.body.find((p: { id: number }) => p.id === productId).stock as number;
  }

  const checkout = async (token: string, body: unknown, headers: Record<string, string> = {}) =>
    request(server())
      .post('/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .set(headers)
      .send((await withSeenPrices(app, body)) as object);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication());
    await app.init();
    const login = await request(server()).post('/auth/login').send({ email: 'admin@shop.test', password: 'admin-demo-passphrase-2026' });
    adminToken = login.body.accessToken;
    const cats = await request(server()).get('/categories');
    categoryId = cats.body[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('відхиляє нульову і від’ємну кількість', async () => {
    const token = await newCustomer('neg');
    const p = await newProduct(5);
    for (const qty of [0, -1]) {
      const res = await checkout(token, { items: [{ productId: p.id, qty }] });
      expect(res.status).toBe(400);
    }
  });

  it('відхиляє ціну, надіслану з браузера', async () => {
    const token = await newCustomer('price');
    const p = await newProduct(5);
    const res = await checkout(token, { items: [{ productId: p.id, qty: 1, priceCents: 1 }] });
    expect(res.status).toBe(400);
  });

  it('відхиляє запит, якщо кількість більша за залишок', async () => {
    const token = await newCustomer('stock');
    const p = await newProduct(2);
    const res = await checkout(token, { items: [{ productId: p.id, qty: 3 }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INSUFFICIENT_STOCK');
    expect(await stockOf(p.id)).toBe(2);
  });

  it('повідомляє про зміну ціни після додавання в кошик і не списує залишок', async () => {
    const token = await newCustomer('chg');
    const p = await newProduct(5);
    const res = await checkout(token, { items: [{ productId: p.id, qty: 1, seenPriceCents: 99900 }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRICE_CHANGED');
    expect(res.body.changes).toEqual([{ productId: p.id, currentPriceCents: 100000 }]);
    expect(await stockOf(p.id)).toBe(5);
  });

    it('без seenPriceCents запит відхиляється (400), залишок не списується', async () => {
    const token = await newCustomer('noseen');
    const p = await newProduct(5);
    const res = await request(server())
      .post('/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .send({ items: [{ productId: p.id, qty: 1 }] });
    expect(res.status).toBe(400);
    expect(await stockOf(p.id)).toBe(5);
  });

  it('кілька змінених цін повертаються разом, а залишки не списуються', async () => {
    const token = await newCustomer('multi');
    const a = await newProduct(5);
    const b = await newProduct(5);
    for (const p of [a, b]) {
      await request(server()).patch(`/admin/products/${p.id}`)
        .set('Authorization', `Bearer ${adminToken}`).send({ priceCents: 110000 });
    }
    const res = await checkout(token, { items: [
      { productId: a.id, qty: 1, seenPriceCents: 100000 },
      { productId: b.id, qty: 1, seenPriceCents: 100000 },
    ] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRICE_CHANGED');
    expect(res.body.changes).toHaveLength(2);
    expect(await stockOf(a.id)).toBe(5);
    expect(await stockOf(b.id)).toBe(5);
  });

  it('два рядки одного товару з різними цінами дають PRICE_CHANGED', async () => {
    const token = await newCustomer('dupprice');
    const p = await newProduct(5);
    const res = await checkout(token, { items: [
      { productId: p.id, qty: 1, seenPriceCents: 100000 },
      { productId: p.id, qty: 1, seenPriceCents: 99900 },
    ] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRICE_CHANGED');
    expect(await stockOf(p.id)).toBe(5);
  });

  it('повторне надсилання з тим самим ключем не списує залишок двічі', async () => {
    const token = await newCustomer('idem');
    const p = await newProduct(5);
    const body = { items: [{ productId: p.id, qty: 2 }] };
    const headers = { 'Idempotency-Key': `key-${suffix}-${p.id}` };
    const a = await checkout(token, body, headers);
    const b = await checkout(token, body, headers);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(await stockOf(p.id)).toBe(3);
  });

  it('конкуренція за останню одиницю: успішний лише один запит', async () => {
    const last = await newProduct(1);
    const [t1, t2] = await Promise.all([newCustomer('r1'), newCustomer('r2')]);
    const [r1, r2] = await Promise.all([
      checkout(t1, { items: [{ productId: last.id, qty: 1 }] }),
      checkout(t2, { items: [{ productId: last.id, qty: 1 }] }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    expect(await stockOf(last.id)).toBe(0);
  });

  it('скасування повертає залишок', async () => {
    const token = await newCustomer('cx');
    const p = await newProduct(3);
    const order = await checkout(token, { items: [{ productId: p.id, qty: 2 }] });
    expect(order.status).toBe(201);
    await request(server())
      .post(`/orders/${order.body.id}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(await stockOf(p.id)).toBe(3);
  });
    it('промокод SALE10 знижує суму на 10%', async () => {
    const token = await newCustomer('promo');
    const p = await newProduct(5);
    const res = await checkout(token, {
      items: [{ productId: p.id, qty: 1 }],
      promoCode: 'SALE10',
    });
    expect(res.status).toBe(201);
    expect(res.body.discountCents).toBe(10000);
    expect(res.body.totalCents).toBe(90000);
  });

  it('неактивний промокод OLD50 відхиляється', async () => {
    const token = await newCustomer('oldpromo');
    const p = await newProduct(5);
    const res = await checkout(token, {
      items: [{ productId: p.id, qty: 1 }],
      promoCode: 'OLD50',
    });
    expect(res.status).toBe(400);
    expect(await stockOf(p.id)).toBe(5);
  });
});