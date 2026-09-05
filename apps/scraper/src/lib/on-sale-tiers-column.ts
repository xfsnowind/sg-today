/**
 * Whether `events.on_sale_tiers` exists in the deployed schema (#61).
 *
 * Separate from `onSaleColumnEnabled()` because the two columns ship in
 * DIFFERENT migrations — `on_sale_at` in `20260903000000_add_on_sale_at.sql`
 * (#60) and this one in `20260906000000_add_on_sale_tiers.sql` — so there is a
 * window where one is deployed and the other is not. One shared flag would
 * force an operator to disable both to work around either.
 *
 * The reason a flag exists at all is production-verified (2026-08-11): an
 * upsert carrying an unknown column does NOT degrade gracefully. PostgREST
 * rejects the WHOLE request and `upsertEvents` throws, losing the ENTIRE
 * batch. So this code must be able to run against the pre-migration schema:
 * set `ON_SALE_TIERS_COLUMN=0` until the migration is applied.
 *
 * Defaults to ON, because the steady state is "migration applied" and a
 * silent default-off would quietly ship a feature that writes nothing.
 */
export function onSaleTiersColumnEnabled(): boolean {
  const flag = process.env.ON_SALE_TIERS_COLUMN;
  return flag !== "0" && flag !== "false";
}
