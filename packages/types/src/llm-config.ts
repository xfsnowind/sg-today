/**
 * Shared LLM provider configuration.
 *
 * URL + model live in one file so a future provider swap, or step 3's
 * runtime selection, only changes this module. Internal helper-function
 * names elsewhere (`fetchDeepSeekJsonWithUsage`, `callDeepSeek`) deliberately
 * still say "deepseek" — step 2 will rename them to a provider-neutral
 * identifier.
 *
 * The API key env var (`DEEPSEEK_API_KEY`) is read directly at call sites
 * because `process.env[CONST]` is harder to read than the literal access
 * and provider rotation almost always means a new env var anyway.
 *
 * Step-1 history: a switch to BigModel GLM-4.7-Flash (free tier) was
 * attempted on 2026-05-05. GLM-4.7-Flash returned HTTP 429 / error 1305
 * "model overloaded", and GLM-4.5-Flash worked but took 15–22s for simple
 * prompts and timed out at 30s on the recurring-schedule prompt. DeepSeek
 * v4-flash (now `deepseek-flash`) returns the same prompts in 3–5s, so we reverted. Re-attempt
 * once a free / cheap provider can match DeepSeek's latency.
 */

// Active defaults — what production code actually hits today.
export const LLM_API_URL = "https://api.deepseek.com/chat/completions";
// `deepseek-flash` is DeepSeek-V4.1-Flash. The legacy `deepseek-v4-flash` is
// still accepted, but that model is retired and its requests are served by
// V4.1-Flash at the Flash price, so the alias buys nothing and can be switched
// off (api-docs.deepseek.com/quick_start/pricing, checked 2026-09-26).
export const LLM_MODEL = "deepseek-flash";

// Alternate provider configs preserved for step 3 (free-tier swap target).
// To activate GLM as the default: change LLM_API_URL / LLM_MODEL above to
// GLM_API_URL / GLM_MODEL and switch the env-var read in deepseek.ts to
// `process.env.GLM_API_KEY`. Mind the latency caveat in the file header.
export const GLM_API_URL = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
export const GLM_MODEL = "glm-4.7-flash";
