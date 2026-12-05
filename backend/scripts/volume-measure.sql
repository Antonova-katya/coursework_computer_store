\timing on
\set ON_ERROR_STOP on

SELECT user_id AS cust_id FROM orders WHERE idempotency_key LIKE 'vol-%' GROUP BY user_id ORDER BY count(*) DESC LIMIT 1 \gset
SELECT id AS sample_id FROM orders WHERE idempotency_key LIKE 'vol-%' ORDER BY id LIMIT 1 \gset
SELECT id AS upd_id FROM orders WHERE status = 'new' AND idempotency_key LIKE 'vol-%' ORDER BY id LIMIT 1 \gset

\echo '== кількість тестових замовлень'
SELECT count(*) FROM orders WHERE idempotency_key LIKE 'vol-%';

\echo '== список замовлень покупця, сортування за датою'
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM orders WHERE user_id = :cust_id ORDER BY created_at DESC LIMIT 20;

\echo '== фільтр за статусом'
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM orders WHERE status = 'paid' ORDER BY created_at DESC LIMIT 20;

\echo '== відкриття запису за id'
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM orders WHERE id = :sample_id;

\echo '== пагінація з великим зсувом (тест обсягу, не шлях застосунку)'
EXPLAIN (ANALYZE, BUFFERS)
SELECT * FROM orders ORDER BY created_at DESC OFFSET 5000 LIMIT 20;

\echo '== зміна стану (відкочується)'
BEGIN;
EXPLAIN (ANALYZE, BUFFERS)
UPDATE orders SET status = 'paid' WHERE id = :upd_id AND status = 'new';
ROLLBACK;
