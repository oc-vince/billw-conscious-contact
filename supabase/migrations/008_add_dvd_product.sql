-- ============================================================
-- 008 — Allow the DVD as a product type
--
-- The DVD sells through the same checkout as the bundles so it gets
-- live USPS rating via Shippo, the same order record, the same
-- confirmation email and the same fulfilment alert. Only the product
-- list needs widening.
--
-- Run this BEFORE deploying the code that references 'dvd', otherwise
-- create-checkout will insert a row the constraint rejects and the
-- customer sees "We couldn't start checkout".
--
-- Safe on a live table: adding a value to a CHECK constraint cannot
-- invalidate existing rows, and the rewrite is metadata-only.
-- ============================================================

alter table public.orders
  drop constraint if exists orders_product_type_check;

alter table public.orders
  add constraint orders_product_type_check
  check (product_type in ('paperback_2', 'kit_paperback', 'dvd'));

-- Verify — expect the three values, and every existing row still valid:
--   select conname, pg_get_constraintdef(oid)
--     from pg_constraint
--    where conrelid = 'public.orders'::regclass and contype = 'c';
--
--   select product_type, count(*) from public.orders group by product_type;
