-- Concert ticket-release timestamp (#60).
--
-- `on_sale_at` is when tickets OPENED, not when they will — SISTIC lists an
-- event only after sale starts, so this is historical metadata driving a
-- "just on sale" signal. Future release times need #61.
--
-- `is_sold_out_known` separates "confirmed available" from "never checked".
-- 13 scrapers hardcode `is_sold_out` false, so filtering on it alone treats
-- unchecked events as available. THREE do read a real upstream field, though —
-- eventbrite.ts:253 and luma.ts:189 both mean genuine sold-out, so the blanket
-- `default false` below would misfile them as never-checked and the backfill
-- corrects that. onepa.ts:214 is deliberately excluded: its `cancelled` flag
-- (onepa.ts:196, `xp.Cancelled === 1`) means the event was called off, which is
-- a different fact from tickets being gone.
alter table events
  add column if not exists on_sale_at        timestamptz,
  add column if not exists is_sold_out_known boolean not null default false;

update events set is_sold_out_known = true where source in ('eventbrite', 'luma');

create index if not exists idx_events_on_sale_at
  on events (on_sale_at desc nulls last);
