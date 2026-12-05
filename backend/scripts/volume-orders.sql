\timing on
\set ON_ERROR_STOP on

-- Попередня партія тестових замовлень
DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE idempotency_key LIKE 'vol-%');
DELETE FROM orders WHERE idempotency_key LIKE 'vol-%';

-- :n задається через psql -v n=...
INSERT INTO orders (user_id, status, total_cents, discount_cents, promo_code, idempotency_key, created_at)
SELECT
    (ARRAY(SELECT id FROM users WHERE email LIKE 'vol%@test.io' ORDER BY id))[1 + (g % 50)],
  (ARRAY['new','paid','shipped','cancelled'])[1 + (g % 4)],
  0, 0, NULL,
  'vol-' || g,
  now() - (random() * interval '365 days')
FROM generate_series(1, :n) AS g;

INSERT INTO order_items (order_id, product_id, product_title, unit_price_cents, qty)
SELECT o.id, p.id, p.title, p.price_cents, 1 + (random() * 2)::int
FROM orders o
CROSS JOIN LATERAL (
  SELECT id, title, price_cents FROM products ORDER BY random() LIMIT 2
) p
WHERE o.idempotency_key LIKE 'vol-%';

UPDATE orders o
SET total_cents = (SELECT COALESCE(SUM(unit_price_cents * qty), 0) FROM order_items i WHERE i.order_id = o.id)
WHERE o.idempotency_key LIKE 'vol-%';

ANALYZE orders;
ANALYZE order_items;
