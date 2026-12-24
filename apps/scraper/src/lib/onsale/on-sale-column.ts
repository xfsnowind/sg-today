/**
 * Whether `events.on_sale_at` / `is_sold_out_known` exist in the deployed
 * schema (#60).
 *
 * Mirrors `priceAskedColumnEnabled()` in price-ask-state.ts, and for the same
 * production-verified reason (2026-08-11): an upsert carrying an unknown
 * column does NOT degrade gracefully — PostgREST rejects the whole request
 * and `upsertEvents` throws on that error, losing the ENTIRE batch. So this
 * code must ship able to run against the pre-migration schema: set
 * `ON_SALE_COLUMN=0` until `20260903000000_add_on_sale_at.sql` is applied.
 *
 * Defaults to ON, because the steady state is "migration applied" and a
 * silent default-off would quietly ship a feature that writes nothing.
 */
export function onSaleColumnEnabled(): boolean {
  const flag = process.env.ON_SALE_COLUMN;
  return flag !== "0" && flag !== "false";
}
