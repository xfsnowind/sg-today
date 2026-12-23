import { requireAdmin } from "@/lib/require-admin";

/**
 * Makes an /admin/api/* handler, which runs only for a caller that
 * `requireAdmin` lets in. Every handler there is made with this:
 * `export const POST = adminRoute(async (request) => ...)`. Without the wrapper
 * the route answers anyone, and tests/api-answers.test.ts fails.
 */
export function adminRoute(
  handler: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const admin = await requireAdmin(request);
    return admin.ok ? handler(request) : admin.response;
  };
}
