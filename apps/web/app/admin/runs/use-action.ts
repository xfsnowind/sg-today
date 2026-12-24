import { useState } from "react";
import { adminFetch } from "@/lib/admin/admin-fetch";
import type { ApiError } from "@/lib/api-answers";

/** The route answered, but not with a 2xx. */
export class Refused extends Error {}

/** Posts to an admin route. A refusal throws the route's reason, or its status when it gives none. */
export async function postAdmin<Answer>(path: string, body?: object): Promise<Answer> {
  const res = await adminFetch(path, {
    method: "POST",
    ...(body && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const answer = (await res.json()) as Answer & Partial<ApiError>;
  if (!res.ok) throw new Refused(answer.error ?? `HTTP ${res.status}`);
  return answer;
}

interface ActionState<T> {
  status: "idle" | "running" | "done" | "error";
  /** What the last click that worked brought. A later click keeps it until it brings another. */
  value?: T;
  /** Why the last click failed. */
  error?: string;
}

/**
 * How the last click of a button that does `run` went, and its click handler.
 * With `idleAfterMs` the button is ready again that long after `run` ended.
 *
 * The state is not useTransition's: React ends all pending async transitions
 * together, so an AI fix would read "Running AI…" until the audit ended too.
 */
export function useAction<T>(run: () => Promise<T>, idleAfterMs?: { done: number; error: number }) {
  const [state, setState] = useState<ActionState<T>>({ status: "idle" });

  async function start() {
    setState(({ value }) => ({ status: "running", value }));
    let end: { status: "done"; value: T } | { status: "error"; error: string };
    try {
      end = { status: "done", value: await run() };
    } catch (e) {
      end = { status: "error", error: e instanceof Error ? e.message : "Network error" };
    }
    setState((s) => ({ ...s, ...end }));
    if (idleAfterMs) {
      setTimeout(() => setState((s) => ({ ...s, status: "idle" })), idleAfterMs[end.status]);
    }
  }

  return [state, start] as const;
}
