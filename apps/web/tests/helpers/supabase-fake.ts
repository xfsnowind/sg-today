/**
 * The in-memory PostgREST fake the scraper tests share, for web tests that
 * mock `@/lib/supabase` or `@/lib/supabase-server`. It stores rows and answers
 * each request from them; its header lists the PostgREST behaviour it keeps.
 * It is the same fake, imported across apps from one place, so a web test and
 * a scraper test cannot disagree about what Supabase returns.
 *
 *   const db = await vi.hoisted(async () => {
 *     const { fakeSupabase } = await import("../helpers/supabase-fake");
 *     return fakeSupabase();
 *   });
 *   vi.mock("@/lib/supabase-server", () => ({ getServerSupabase: () => db.client }));
 */
export { addReplaceOccurrences, fakeSupabase } from "../../../scraper/tests/helpers/supabase-fake";
