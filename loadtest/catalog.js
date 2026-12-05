import http from 'k6/http';
import { check, sleep } from 'k6';

const VUS = Number(__ENV.VUS ?? 5);          // 5, 10 або 25
const BASE = __ENV.BASE_URL ?? 'http://localhost:3000';

export const options = {
  stages: [
    { duration: '1m', target: VUS },   // прогрівання
    { duration: '3m', target: VUS },   // сталий режим
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
  },
};

export default function () {
  const list = http.get(`${BASE}/products?page=1&pageSize=9&sort=price_asc`);
  check(list, { 'список 200': (r) => r.status === 200 });

  // Беремо id з реально отриманого списку, а не вгадуємо їх.
  const items = list.status === 200 ? list.json('items') : [];
  if (items.length > 0) {
    const pick = items[Math.floor(Math.random() * items.length)];
    const one = http.get(`${BASE}/products/${pick.id}`);
    check(one, { 'картка 200': (r) => r.status === 200 });
  }

  sleep(1);
}