import type { NextResponse } from "next/server";
import type { ApiError } from "@/lib/api-answers";
import { requireAdmin } from "@/lib/admin/require-admin";

/**
 * Makes an /admin/api/* handler, which runs only for a caller that
 * `requireAdmin` lets in. Every handler there is made with this:
 * `export const POST = adminRoute<ApiOk>(async (request) => ...)`. Without the
 * wrapper the route answers anyone, and tests/api-answers.test.ts fails.
 *
 * `Answer` is what the route answers when it succeeds (lib/admin/contracts.ts).
 */
export function adminRoute<Answer>(
  handler: (request: Request) => Promise<NextResponse<Answer | ApiError>>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const admin = await requireAdmin(request);
    return admin.ok ? handler(request) : admin.response;
  };
}
