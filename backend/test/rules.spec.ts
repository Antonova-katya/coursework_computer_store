import 'dotenv/config';
import { withSeenPrices } from './helpers';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/configure-app';

// Додаткові правила і права доступу. Працюють з реальною PostgreSQL.
describe('Правила, права доступу, пошук (реальна БД)', () => {
  let app: INestApplication;
  let adminToken = '';
  let categoryId = 0;
  const suffix = Date.now();
  let seq = 0;

  const server = () => app.getHttpServer();
  const uniq = (tag: string) => `${tag}${suffix}${++seq}`;
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function newCustomer(tag = 'u') {
    const res = await request(server())
      .post('/auth/register')
      .send({ email: `${uniq(tag)}@test.io`, password: 'secret-passphrase-2026' });
    return { token: res.body.accessToken as string };
  }

  async function makeProduct(opts: { title?: string; stock: number; priceCents?: number }) {
    const res = await request(server())
      .post('/admin/products')
      .set(adminAuth())
      .send({
        title: opts.title ?? uniq('Тест'),
        priceCents: opts.priceCents ?? 100000,
        stock: opts.stock,
        categoryId,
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

  async function setStatus(orderId: number, status: 'paid' | 'shipped') {
    return request(server())
      .patch(`/admin/orders/${orderId}/status`)
      .set(adminAuth())
      .send({ status });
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
    categoryId = cats.body[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  // ---------- Автентифікація і права ----------

  it('реєстрація з уже зайнятим email відхиляється (400)', async () => {
    const email = `${uniq('dup')}@test.io`;
    const first = await request(server()).post('/auth/register').send({ email, password: 'secret-passphrase-2026' });
    expect(first.status).toBe(201);
    const second = await request(server()).post('/auth/register').send({ email, password: 'secret-passphrase-2026' });
    expect(second.status).toBe(400);
  });

  it('реєстрація з некоректним email або коротким паролем відхиляється (400)', async () => {
    const badEmail = await request(server()).post('/auth/register').send({ email: 'не-email', password: 'secret-passphrase-2026' });
    expect(badEmail.status).toBe(400);
    const shortPass = await request(server()).post('/auth/register').send({ email: `${uniq('sp')}@test.io`, password: 'abc' });
    expect(shortPass.status).toBe(400);
  });

  it('адмінські маршрути без токена дають 401, з токеном покупця — 403', async () => {
    const customer = await newCustomer('acl');
    const anon = await request(server()).get('/admin/products');
    expect(anon.status).toBe(401);
    const asCustomer = await request(server())
      .get('/admin/products')
      .set('Authorization', `Bearer ${customer.token}`);
    expect(asCustomer.status).toBe(403);
  });

  it('покупець не бачить і не скасовує чуже замовлення (404)', async () => {
    const owner = await newCustomer('own');
    const other = await newCustomer('oth');
    const p = await makeProduct({ stock: 3 });
    const order = await checkout(owner.token, { items: [{ productId: p.id, qty: 1 }] });
    expect(order.status).toBe(201);

    const read = await request(server())
      .get(`/orders/${order.body.id}`)
      .set('Authorization', `Bearer ${other.token}`);
    expect(read.status).toBe(404);

    const cancel = await request(server())
      .post(`/orders/${order.body.id}/cancel`)
      .set('Authorization', `Bearer ${other.token}`);
    expect(cancel.status).toBe(404);
    expect(await stockOf(p.id)).toBe(2);
  });

  // ---------- Валідація кошика ----------

  it('порожній список позицій відхиляється (400)', async () => {
    const c = await newCustomer('empty');
    const res = await checkout(c.token, { items: [] });
    expect(res.status).toBe(400);
  });

  it('кількість більша за 99 відхиляється (400)', async () => {
    const c = await newCustomer('max');
    const p = await makeProduct({ stock: 200 });
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 100 }] });
    expect(res.status).toBe(400);
    expect(await stockOf(p.id)).toBe(200);
  });

  it('дві рядки одного товару зводяться в одну позицію', async () => {
    const c = await newCustomer('merge');
    const p = await makeProduct({ stock: 3 });
    const res = await checkout(c.token, {
      items: [
        { productId: p.id, qty: 1 },
        { productId: p.id, qty: 2 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].qty).toBe(3);
    expect(await stockOf(p.id)).toBe(0);
  });

  it('неактивний товар не можна оформити (409 PRODUCT_UNAVAILABLE)', async () => {
    const c = await newCustomer('inact');
    const p = await makeProduct({ stock: 5 });
    await request(server())
      .patch(`/admin/products/${p.id}`)
      .set(adminAuth())
      .send({ active: false })
      .expect(200);
    const res = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PRODUCT_UNAVAILABLE');
    expect(await stockOf(p.id)).toBe(5);
  });

  it('неактивний товар не відкривається в картці (404)', async () => {
    const p = await makeProduct({ stock: 1 });
    await request(server())
      .patch(`/admin/products/${p.id}`)
      .set(adminAuth())
      .send({ active: false })
      .expect(200);
    const res = await request(server()).get(`/products/${p.id}`);
    expect(res.status).toBe(404);
  });

  // ---------- Знімок ціни і залишок в адмінці ----------

  it('зміна ціни адміном не змінює вже оформлене замовлення', async () => {
    const c = await newCustomer('snap');
    const p = await makeProduct({ stock: 5, priceCents: 100000 });
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 2 }] });
    expect(order.status).toBe(201);

    await request(server())
      .patch(`/admin/products/${p.id}`)
      .set(adminAuth())
      .send({ priceCents: 250000 })
      .expect(200);

    const read = await request(server())
      .get(`/orders/${order.body.id}`)
      .set('Authorization', `Bearer ${c.token}`);
    expect(read.body.totalCents).toBe(200000);
    expect(read.body.items[0].unitPriceCents).toBe(100000);
  });

  it('адмін не може встановити від’ємний залишок або ціну (400)', async () => {
    const p = await makeProduct({ stock: 5 });
    const negStock = await request(server())
      .patch(`/admin/products/${p.id}`)
      .set(adminAuth())
      .send({ stock: -1 });
    expect(negStock.status).toBe(400);

    const negPrice = await request(server())
      .post('/admin/products')
      .set(adminAuth())
      .send({ title: uniq('Мінус'), priceCents: -100, stock: 1, categoryId });
    expect(negPrice.status).toBe(400);
    expect(await stockOf(p.id)).toBe(5);
  });

  // ---------- Статуси і скасування ----------

  it('перехід «нове → відправлено» пропускаючи «оплачено» відхиляється (409)', async () => {
    const c = await newCustomer('skip');
    const p = await makeProduct({ stock: 2 });
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] });
    const res = await setStatus(order.body.id, 'shipped');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('BAD_TRANSITION');
  });

  it('оплачене: покупець не скасовує (409), адмін скасовує і повертає залишок', async () => {
    const c = await newCustomer('paid');
    const p = await makeProduct({ stock: 4 });
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 2 }] });
    const id = order.body.id;
    expect((await setStatus(id, 'paid')).status).toBe(200);

    const byCustomer = await request(server())
      .post(`/orders/${id}/cancel`)
      .set('Authorization', `Bearer ${c.token}`);
    expect(byCustomer.status).toBe(409);
    expect(await stockOf(p.id)).toBe(2);

    const byAdmin = await request(server())
      .post(`/orders/${id}/cancel`)
      .set(adminAuth());
    expect(byAdmin.status).toBe(201);
    expect(await stockOf(p.id)).toBe(4);
  });

  it('відправлене замовлення не скасовується ні покупцем, ні адміном (409)', async () => {
    const c = await newCustomer('ship');
    const p = await makeProduct({ stock: 3 });
    const order = await checkout(c.token, { items: [{ productId: p.id, qty: 1 }] });
    const id = order.body.id;
    expect((await setStatus(id, 'paid')).status).toBe(200);
    expect((await setStatus(id, 'shipped')).status).toBe(200);
    
    const res = await request(server())
      .post(`/orders/${id}/cancel`)
      .set(adminAuth());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_CANCELLABLE');
    expect(await stockOf(p.id)).toBe(2);
  });

  // ---------- Конкуренція ----------

  it('три покупці на два залишки: два успішні, один конфлікт, залишок 0', async () => {
    const p = await makeProduct({ stock: 2 });
    const buyers = await Promise.all([newCustomer('c1'), newCustomer('c2'), newCustomer('c3')]);
    const results = await Promise.all(
      buyers.map((b) => checkout(b.token, { items: [{ productId: p.id, qty: 1 }] })),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 201, 409]);
    expect(await stockOf(p.id)).toBe(0);
  });

  // ---------- Каталог: пошук, фільтри, сторінкування ----------

  it('пошук і фільтр наявності повертають лише відповідні товари', async () => {
    const tag = uniq('Фільтр');
    await makeProduct({ title: `${tag} A`, stock: 0, priceCents: 50000 });
    await makeProduct({ title: `${tag} B`, stock: 3, priceCents: 70000 });

    const all = await request(server()).get('/products').query({ q: tag });
    expect(all.body.total).toBe(2);

    const inStock = await request(server()).get('/products').query({ q: tag, inStock: 'true' });
    expect(inStock.body.total).toBe(1);
    expect(inStock.body.items[0].title).toBe(`${tag} B`);

    // minPrice задається в грн: 600 грн = 60000 копійок
    const priced = await request(server()).get('/products').query({ q: tag, minPrice: 600 });
    expect(priced.body.total).toBe(1);
    expect(priced.body.items[0].title).toBe(`${tag} B`);
  });

  it('сторінкування і сортування за ціною без перетину сторінок', async () => {
    const tag = uniq('Сторінка');
    await makeProduct({ title: `${tag} X`, stock: 1, priceCents: 30000 });
    await makeProduct({ title: `${tag} Y`, stock: 1, priceCents: 10000 });
    await makeProduct({ title: `${tag} Z`, stock: 1, priceCents: 20000 });

    const page1 = await request(server())
      .get('/products')
      .query({ q: tag, sort: 'price_asc', pageSize: 2, page: 1 });
    expect(page1.body.total).toBe(3);
    expect(page1.body.items.map((i: { priceCents: number }) => i.priceCents)).toEqual([10000, 20000]);

    const page2 = await request(server())
      .get('/products')
      .query({ q: tag, sort: 'price_asc', pageSize: 2, page: 2 });
    expect(page2.body.items.map((i: { priceCents: number }) => i.priceCents)).toEqual([30000]);
  });
});