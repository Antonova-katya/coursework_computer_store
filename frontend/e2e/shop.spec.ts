import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { request as pwRequest } from '@playwright/test';

const API = 'http://localhost:3000';

// Поповнює залишки через API адміна, щоб повторні прогони не залежали від попередніх покупок.
test.beforeAll(async () => {
  const ctx = await pwRequest.newContext();
  const login = await ctx.post(`${API}/auth/login`, {
    data: { email: 'admin@shop.test', password: 'admin-demo-passphrase-2026' },
  });
  const { accessToken } = await login.json();
  const headers = { Authorization: `Bearer ${accessToken}` };
  const products = await (await ctx.get(`${API}/admin/products`, { headers })).json();
  for (const p of products) {
    // товар із нульовим залишком лишаємо: він потрібен для стану «немає в наявності»
    if (p.active && p.stock > 0 && p.stock < 10) {
      await ctx.post(`${API}/admin/products/${p.id}/stock`, { headers, data: { delta: 20 } });
    }
  }
  await ctx.dispose();
});

async function login(page: Page, email: string, password: string) {
  await page.getByRole('button', { name: 'Вхід', exact: true }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Увійти', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Вийти', exact: true })).toBeVisible();
}

// Відкриває перший товар каталогу. Не залежить від пошуку і конкретної назви.
async function openFirstProduct(page: Page) {
  const link = page.locator('.product-title a').first();
  await expect(link).toBeVisible({ timeout: 15000 });
  const name = ((await link.textContent()) ?? '').trim();
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return name;
}

test('каталог відкривається і картка товару показує опис', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Каталог' })).toBeVisible();
  await openFirstProduct(page);
  await expect(page.getByRole('heading', { name: 'Опис' })).toBeVisible();
});

test('гість при оформленні отримує запит на вхід', async ({ page }) => {
  await page.goto('/');
  await openFirstProduct(page);
  await page.getByRole('button', { name: 'В кошик', exact: true }).click();
  await page.getByRole('button', { name: /^Кошик/ }).click();
  await page.getByRole('button', { name: 'Оформити', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Увійти', exact: true })).toBeVisible();
});

test('покупець оформлює замовлення і бачить його номер', async ({ page }) => {
  await page.goto('/');
  await login(page, 'customer@shop.test', 'customer-demo-passphrase-2026');
  await openFirstProduct(page);
  await page.getByRole('button', { name: 'В кошик', exact: true }).click();
  await page.getByRole('button', { name: /^Кошик/ }).click();
  await page.getByRole('button', { name: 'Оформити', exact: true }).click();
  await expect(page.getByText(/Замовлення №\d+ створено/)).toBeVisible();
});

test('покупець не бачить адмін-панелі', async ({ page }) => {
  await page.goto('/');
  await login(page, 'customer@shop.test', 'customer-demo-passphrase-2026');
  await expect(page.getByRole('button', { name: 'Адмін', exact: true })).toHaveCount(0);
});

test('адміністратор відкриває панель і бачить вкладки', async ({ page }) => {
  await page.goto('/');
  await login(page, 'admin@shop.test', 'admin-demo-passphrase-2026');
  await page.getByRole('button', { name: 'Адмін', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Адміністрування' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Товари', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Замовлення', exact: true })).toBeVisible();
});

test('каталог без серйозних порушень доступності (axe, WCAG 2.2 AA)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Каталог' })).toBeVisible();
  await axeCritical(page, 'каталог');
});

async function apiLogin(email: string, password: string): Promise<string> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.post(`${API}/auth/login`, { data: { email, password } });
  if (!r.ok()) throw new Error(`login ${email}: ${r.status()}`);
  const { accessToken } = await r.json();
  await ctx.dispose();
  return accessToken as string;
}

// Кількість замовлень поточного покупця через API.
async function ordersCount(token: string): Promise<number> {
  const ctx = await pwRequest.newContext();
  const r = await ctx.get(`${API}/orders`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await r.json();
  await ctx.dispose();
  if (!r.ok()) throw new Error(`GET /orders: ${r.status()} ${JSON.stringify(body)}`);
  if (Array.isArray(body)) return body.length;
  if (typeof body.total === 'number') return body.total;
  throw new Error(`GET /orders: неочікувана форма ${JSON.stringify(body).slice(0, 200)}`);
}

test('повтор «Оформити» після обриву відповіді не створює друге замовлення', async ({ page }) => {
  const token = await apiLogin('customer@shop.test', 'customer-demo-passphrase-2026');
  const before = await ordersCount(token);
  expect(before).toEqual(expect.any(Number));

  await page.goto('/');
  await login(page, 'customer@shop.test', 'customer-demo-passphrase-2026');

  // Сервер виконує запит, але браузер не отримує відповідь.
  await page.route('**/orders/checkout', async (route) => {
    await route.fetch();
    await route.abort();
  });

  await openFirstProduct(page);
  await page.getByRole('button', { name: 'В кошик', exact: true }).click();
  await page.getByRole('button', { name: /^Кошик/ }).click();
  await page.getByRole('button', { name: 'Оформити', exact: true }).click();
  await expect(page.getByText(/Помилка/)).toBeVisible();

  // Перезавантаження і повторне оформлення.
  await page.unroute('**/orders/checkout');
  await page.reload();
  await page.getByRole('button', { name: /^Кошик/ }).click();
  await page.getByRole('button', { name: 'Оформити', exact: true }).click();
  await expect(page.getByText(/Замовлення №\d+ створено/)).toBeVisible();

  // Має з'явитися рівно одне нове замовлення.
  expect(await ordersCount(token)).toBe(before + 1);
});

async function axeCritical(page: Page, label: string) {
  const r = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const bad = r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(bad, `${label}: ${JSON.stringify(bad, null, 2)}`).toEqual([]);
}

test('екрани входу, кошика і замовлень без серйозних порушень доступності', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Вхід', exact: true }).click();
  await axeCritical(page, 'вхід');

  await page.getByRole('button', { name: /^Кошик/ }).click();
  await axeCritical(page, 'кошик');

  await login(page, 'customer@shop.test', 'customer-demo-passphrase-2026');
  await page.getByRole('button', { name: 'Мої замовлення', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Мої замовлення' })).toBeVisible();
  await axeCritical(page, 'замовлення');
});