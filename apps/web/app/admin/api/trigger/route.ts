/**
 * POST /admin/api/trigger
 * Triggers the GitHub Actions scraper workflow via workflow_dispatch.
 * Requires GITHUB_TOKEN env var with actions:write scope.
 */

export const runtime = "edge";

import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-admin";

const GITHUB_REPO = "xfsnowind/sg-today";
const WORKFLOW_FILE = "scraper.yml";

// GitHub rejects API requests without a User-Agent, and the edge runtime's fetch sends none.
const headers = (token: string) => ({
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "sgtoday-admin-trigger",
  "Content-Type": "application/json",
});

export async function POST(request: Request) {
  try {
    await requireAdmin(request);
  } catch (r) {
    return r as Response;
  }
  const token = process.env.GITHUB_TOKEN;
  console.log("[trigger] GITHUB_TOKEN present:", !!token);
  if (!token) {
    return NextResponse.json({ error: "GITHUB_TOKEN not configured" }, { status: 500 });
  }

  const base = `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${WORKFLOW_FILE}`;

  // Enable the workflow first (no-op if already enabled, safe to call always)
  await fetch(`${base}/enable`, { method: "PUT", headers: headers(token) });

  // Trigger dispatch
  const res = await fetch(`${base}/dispatches`, {
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({ ref: "main" }),
  });

  if (res.status === 204) {
    return NextResponse.json({ success: true });
  }

  const text = await res.text();
  return NextResponse.json({ error: text }, { status: res.status });
}
