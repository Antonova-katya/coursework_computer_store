import http from 'k6/http';
import { check, sleep } from 'k6';

const VUS = Number(__ENV.VUS ?? 5); // 5, 10 або 25
const BASE = __ENV.BASE_URL ?? 'http://localhost:3000';

const CUSTOMER = {
  email: __ENV.CUSTOMER_EMAIL ?? 'customer@shop.test',
  password: __ENV.CUSTOMER_PASSWORD ?? 'customer-demo-passphrase-2026',
};
const ADMIN = {
  email: __ENV.ADMIN_EMAIL ?? 'admin@shop.test',
  password: __ENV.ADMIN_PASSWORD ?? 'admin-demo-passphrase-2026',
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const options = {
  stages: [
    { duration: '1m', target: VUS }, // прогрівання
    { duration: '3m', target: VUS }, // сталий режим
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
  },
};

function login(creds) {
  const r = http.post(`${BASE}/auth/login`, JSON.stringify(creds), { headers: JSON_HEADERS });
  // Nest повертає 201 для POST, тому приймаємо будь-який успішний статус 2xx
  if (r.status < 200 || r.status > 299) {
    throw new Error(`login failed: ${r.status}`);
  }
  return r.json('accessToken');
}

export function setup() {
  const adminToken = login(ADMIN);

  const list = http.get(`${BASE}/products?page=1&pageSize=1&sort=price_asc`).json('items');
  if (!list || list.length === 0) {
    throw new Error('немає активних товарів для тесту');
  }
  const productId = list[0].id;

  // Великий запас залишку на час прогону (дельта, а не абсолютне значення)
  const adj = http.post(
    `${BASE}/admin/products/${productId}/stock`,
    JSON.stringify({ delta: 1000000 }),
    { headers: { ...JSON_HEADERS, Authorization: `Bearer ${adminToken}` } },
  );
  if (adj.status < 200 || adj.status > 299) {
    throw new Error(`stock setup failed: ${adj.status}`);
  }

  return { customerToken: login(CUSTOMER), productId };
}

// Унікальний ключ ідемпотентності на кожне оформлення (1..64 символи)
function idemKey() {
  return `k6-${__VU}-${__ITER}-${Date.now()}`.slice(0, 64);
}

export default function (data) {
  // Беремо поточну ціну з картки товару, як це робить фронтенд перед оформленням
  const card = http.get(`${BASE}/products/${data.productId}`);
  check(card, { 'картка 200': (r) => r.status === 200 });
  const priceCents = card.status === 200 ? card.json('priceCents') : 0;

  const body = JSON.stringify({
    items: [{ productId: data.productId, qty: 1, seenPriceCents: priceCents }],
  });

  const res = http.post(`${BASE}/orders/checkout`, body, {
    headers: {
      ...JSON_HEADERS,
      Authorization: `Bearer ${data.customerToken}`,
      'Idempotency-Key': idemKey(),
    },
    responseCallback: http.expectedStatuses(201, 409),
  });

  check(res, {
    'оформлено (201) або бізнес-відмова (409)': (r) => r.status === 201 || r.status === 409,
  });

  sleep(1);
}