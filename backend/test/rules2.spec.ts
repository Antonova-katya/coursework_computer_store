import 'dotenv/config';
import { withSeenPrices } from './helpers';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';

describe('Додаткові правила, граничні значення, ідемпотентність (реальна БД)', () => {
  let app: INestApplication;
  let adminToken = '';
  let categoryA = 0;
  let categoryB = 0;
  const suffix = Date.now();
  let seq = 0;

  const server = () => app.getHttpServer();
  const uniq = (tag: string) => `${tag}${suffix}${++seq}`;
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function newCustomer(tag = 'u') {
    const email = `${uniq(tag)}@test.io`;
    const res = await request(server())
      .post('/auth/register')
      .send({ email, password: 'secret-passphrase-2026' });
    return { token: res.body.accessToken as string, email };
  }

  async function makeProduct(opts: { title?: string; stock: number; priceCents?: number; categoryId?: number }) {
    const res = await request(server())
      .post('/admin/products')
      .set(adminAuth())
      .send({
        title: opts.title ?? uniq('Тест'),
        priceCents: opts.priceCents ?? 100000,
        stock: opts.stock,
        categoryId: opts.categoryId ?? categoryA,
      });
    expect(res.status).toBe(201);
    return res.body as { id: number; priceCents: number; stock: number };
  }

  const checkout = async (token: string, body: unknown, headers: Record<string, string> = {}) =>
    request(server())
      .post('/orders/checkout')
      .set('Authorization', `Bearer ${token}`)
      .set(headers)
      .send((await withSeenPrices(app, body)) as object);

  async function stockOf(productId: number) {
    const res = await request(server()).get('/admin/products').set(adminAuth());
    return res.body.find((p: { id: number }) => p.id === productId).stock as number;
  }

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(mod.createNestApplication());
    await app.init();
    const login = await request(server())
      .post('/auth/login')
      .send({ email: 'admin@shop.test', password: 'admin-demo-passphrase-2026' });
    adminToken = login.body.accessToken;
    const cats = await request(server()).get('/categories');
    categoryA = cats.body[0].id;
    categoryB = cats.body[1].id;
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------- Промокоди ----------

  it('промокод не чутливий до регістру: sale10 дає ту саму знижку і зберігається як SALE10', async () => {
    const c = await newCustomer('lower');
    const p = await makeProduct({ stock: 2, priceCents: 100000 });
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }], promoCode: 'sale10' });
    expect(res.status).toBe(201);
    expect(res.body.discountCents).toBe(10000);
    expect(res.body.totalCents).toBe(90000);
    expect(res.body.promoCode).toBe('SALE10');
  });

  it('невідомий промокод відхиляється (400 PROMO_INVALID) і залишок не змінюється', async () => {
    const c = await newCustomer('nopromo');
    const p = await makeProduct({ stock: 2 });
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }], promoCode: 'NOPE' });
    expect(res.status).toBe(400);
    expect(await stockOf(p.id)).toBe(2);
  });

  it('порожній рядок промокоду ігнорується: замовлення без знижки', async () => {
    const c = await newCustomer('emptypromo');
    const p = await makeProduct({ stock: 2, priceCents: 50000 });
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }], promoCode: '' });
    expect(res.status).toBe(201);
    expect(res.body.discountCents).toBe(0);
    expect(res.body.totalCents).toBe(50000);
  });

  // ---------- Граничні значення ----------

  it('товар з ціною 0 дозволено оформити, сума дорівнює 0', async () => {
    const c = await newCustomer('zero');
    const p = await makeProduct({ stock: 1, priceCents: 0 });
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.totalCents).toBe(0);
  });

  it('мінімальна ціна більша за максимальну дає порожній результат, а не помилку', async () => {
    const tag = uniq('Межі');
    await makeProduct({ title: `${tag} A`, stock: 1, priceCents: 50000 });
    const res = await request(server()).get('/products').query({ q: tag, minPrice: 900, maxPrice: 100 });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
    expect(res.body.items).toEqual([]);
  });

  it('сторінка за межами результатів повертає порожній список, але правильний total', async () => {
    const tag = uniq('Далеко');
    await makeProduct({ title: `${tag} A`, stock: 1 });
    await makeProduct({ title: `${tag} B`, stock: 1 });
    const res = await request(server())
      .get('/products')
      .query({ q: tag, page: 50, pageSize: 2 });
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items).toEqual([]);
  });

  it('некоректний ідентифікатор товару в URL відхиляється (400)', async () => {
    const res = await request(server()).get('/products/abc');
    expect(res.status).toBe(400);
  });

  // ---------- Фільтр за категорією ----------

  it('фільтр за категорією повертає лише товари цієї категорії', async () => {
    const tag = uniq('Категорія');
    await makeProduct({ title: `${tag} A`, stock: 1, categoryId: categoryA });
    const inA = await request(server()).get('/products').query({ q: tag, category: categoryA });
    expect(inA.body.total).toBe(1);
    const inB = await request(server()).get('/products').query({ q: tag, category: categoryB });
    expect(inB.body.total).toBe(0);
  });

  // ---------- Ідемпотентність ----------

  it('той самий ключ з іншим тілом запиту повертає первинне замовлення і не списує залишок вдруге', async () => {
    const c = await newCustomer('idemdiff');
    const p = await makeProduct({ stock: 5 });
    const headers = { 'Idempotency-Key': uniq('key') };
    const first = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] }, headers);
    expect(first.status).toBe(201);

    const second = await checkout(c.token, { items: [{ productId: p.id, qty: 3 }] }, headers);
    expect(second.body.id).toBe(first.body.id);
    expect(second.body.items[0].qty).toBe(1);
    expect(await stockOf(p.id)).toBe(4);
  });

  it('повтор з тим самим ключем після скасування повертає скасоване замовлення і не списує залишок знову', async () => {
    const c = await newCustomer('idemcancel');
    const p = await makeProduct({ stock: 3 });
    const headers = { 'Idempotency-Key': uniq('key') };
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 2 }] }, headers);
    expect(order.status).toBe(201);

    await request(server())
      .post(`/orders/${order.body.id}/cancel`)
      .set('Authorization', `Bearer ${c.token}`)
      .expect(201);
    expect(await stockOf(p.id)).toBe(3);

    const again = await checkout(c.token, { items: [{ productId: p.id, qty: 2 }] }, headers);
    expect(again.body.id).toBe(order.body.id);
    expect(again.body.status).toBe('cancelled');
    expect(await stockOf(p.id)).toBe(3);
  });

  // ---------- Автентифікація ----------

  it('вхід з правильним паролем видає токен, з неправильним — 401', async () => {
    const c = await newCustomer('login');
    const ok = await request(server())
      .post('/auth/login')
      .send({ email: c.email, password: 'secret-passphrase-2026' });
    expect(ok.status).toBe(201);
    expect(typeof ok.body.accessToken).toBe('string');

    const bad = await request(server())
      .post('/auth/login')
      .send({ email: c.email, password: 'wrong-pass' });
    expect(bad.status).toBe(401);
  });

  // ---------- Права адміністратора ----------

  it('адмін бачить замовлення покупця в списку і може скасувати нове замовлення', async () => {
    const c = await newCustomer('adminsee');
    const p = await makeProduct({ stock: 2 });
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] });
    expect(order.status).toBe(201);

    const list = await request(server())
      .get('/admin/orders')
      .query({ status: 'new' })
      .set(adminAuth());

    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.items)).toBe(true);
    expect(list.body.items.some((o: { id: number }) => o.id === order.body.id)).toBe(true);

    const cancel = await request(server())
      .post(`/orders/${order.body.id}/cancel`)
      .set(adminAuth());
    expect(cancel.status).toBe(201);
    expect(await stockOf(p.id)).toBe(2);
  });

  // ---------- Конкуренція: скасування і оформлення одночасно ----------

  it('скасування і нове оформлення за одну одиницю одночасно: залишок узгоджений', async () => {
    const seller = await newCustomer('race-a');
    const buyer = await newCustomer('race-b');
    const p = await makeProduct({ stock: 1 });

    const first = await checkout(seller.token, { items: [{ productId: p.id, qty: 1 }] });
    expect(first.status).toBe(201);
    expect(await stockOf(p.id)).toBe(0);

    const [cancelRes, buyRes] = await Promise.all([
      request(server())
        .post(`/orders/${first.body.id}/cancel`)
        .set('Authorization', `Bearer ${seller.token}`),
      checkout(buyer.token, { items: [{ productId: p.id, qty: 1 }] }),
    ]);

    expect(cancelRes.status).toBe(201);
    expect([201, 409]).toContain(buyRes.status);
    // Якщо покупець встиг раніше за скасування, залишок 0; інакше повернено 1 і покупець купив його.
    const expected = buyRes.status === 201 ? 0 : 1;
    expect(await stockOf(p.id)).toBe(expected);
  });

  // ---------- Продуктивність (навчальний орієнтир) ----------

  it('каталог відповідає за < 800 мс у 10 повторах (навчальний орієнтир, не загальна норма)', async () => {
    const times: number[] = [];
    for (let i = 0; i < 10; i++) {
      const t0 = Date.now();
      const res = await request(server()).get('/products').query({ pageSize: 9, sort: 'price_asc' });
      times.push(Date.now() - t0);
      expect(res.status).toBe(200);
    }
    expect(Math.max(...times)).toBeLessThan(800);
  });

  it('завеликі значення відхиляються (400), а не дають 500', async () => {
    const cats = await request(server()).get('/categories');
    const categoryId = cats.body[0].id;
    const create = await request(server()).post('/admin/products').set(adminAuth())
      .send({ title: 'Завелика ціна', priceCents: 1e12, stock: 1, categoryId });
    expect(create.status).toBe(400);
    const page = await request(server()).get('/products?page=999999999999');
    expect(page.status).toBe(400);
    const price = await request(server()).get('/products?minPrice=99999999999');
    expect(price.status).toBe(400);
  });
});