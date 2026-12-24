// `date_format_rules.extract_logic` is the BODY of a function, not a function
// expression. The scraper executes it inside a `node:vm` sandbox
// (runExtractSandboxed in apps/scraper/src/lib/rules/rule-safety.ts — no host globals,
// wall-clock timeout), which wraps the body in its own `function (text) { ... }`
// shell. `new Function` only runs in the admin pages' Worker sandbox
// (lib/admin/rule-sandbox.ts), because the Cloudflare edge runtime forbids
// server-side eval — the scraper does NOT use `new Function`.
//
// DeepSeek's prompt asks for "a JavaScript function body" but the model
// frequently returns a full `function (text) { ... }` or `function name(text)
// { ... }` expression. Saving that verbatim makes the rule a no-op at scrape
// time — the inner declaration runs but never executes — and Test Rule throws
// "Function statements require a function name" on the unnamed form.
//
// Strip that outer wrapper so admin-edited drafts can be saved as-is.
export function normalizeExtractLogic(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return trimmed;

  // function (text) { ... }   |   function name(text) { ... }
  const fnMatch = trimmed.match(/^function(?:\s+[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{([\s\S]*)\}$/);
  if (fnMatch) return fnMatch[1].trim();

  // (text) => { ... }   |   text => { ... }
  const arrowBlockMatch = trimmed.match(/^\(?[^)]*\)?\s*=>\s*\{([\s\S]*)\}$/);
  if (arrowBlockMatch) return arrowBlockMatch[1].trim();

  return trimmed;
}
