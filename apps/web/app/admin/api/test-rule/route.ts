import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const { rawText, extractLogic } = await request.json();

  if (!rawText || !extractLogic) {
    return NextResponse.json(
      { success: false, error: "rawText and extractLogic required" },
      { status: 400 },
    );
  }

  try {
    // Admin-authored extraction code, executed server-side only.
    // This endpoint is behind Supabase Auth — only authenticated admins can call it.
    const fn = new Function("text", extractLogic) as (text: string) => unknown;
    const result = fn(rawText);
    return NextResponse.json({ success: true, result });
  } catch (err) {
    return NextResponse.json({
      success: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
