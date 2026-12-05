import { INestApplication } from '@nestjs/common';
import request from 'supertest';

// Для кожної позиції без seenPriceCents підставляє поточну ціну з API,
// щоб тести бізнес-правил не залежали від захисту «ціна з кошика».
export async function withSeenPrices(app: INestApplication, body: any) {
  if (!body || !Array.isArray(body.items)) return body;
  const items = await Promise.all(
    body.items.map(async (it: any) => {
      if (it.seenPriceCents !== undefined || typeof it.productId !== 'number') return it;
      const res = await request(app.getHttpServer()).get(`/products/${it.productId}`);
      // неактивний товар (404): сервер відхилить його раніше за перевірку ціни
      return { ...it, seenPriceCents: res.status === 200 ? res.body.priceCents : 0 };
    }),
  );
  return { ...body, items };
}