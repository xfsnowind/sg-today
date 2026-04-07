"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

interface ReviewEvent {
  id: string;
  title: string;
  source: string;
  source_url: string | null;
  raw_date_text: string | null;
  start_time: string;
  end_time: string | null;
  review_status: string;
  deepseek_response: Record<string, unknown> | null;
}

export default function AdminReviewPage() {
  const [events, setEvents] = useState<ReviewEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"needs_review" | "auto_resolved" | "confirmed" | "all">(
    "needs_review",
  );

  useEffect(() => {
    async function load() {
      setLoading(true);
      let query = supabase
        .from("events")
        .select(
          "id, title, source, source_url, raw_date_text, start_time, end_time, review_status, deepseek_response",
        )
        .not("review_status", "is", null)
        .order("created_at", { ascending: false })
        .limit(100);

      if (filter !== "all") {
        query = query.eq("review_status", filter);
      }

      const { data } = await query;
      setEvents((data ?? []) as ReviewEvent[]);
      setLoading(false);
    }
    load();
  }, [filter]);

  const formatSGT = (iso: string) =>
    new Date(iso).toLocaleString("en-SG", {
      timeZone: "Asia/Singapore",
      dateStyle: "medium",
      timeStyle: "short",
    });

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">Event Review</h1>
        <div className="flex gap-2">
          {(["needs_review", "auto_resolved", "confirmed", "all"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${filter === f ? "bg-[var(--color-orange)] text-white" : "bg-white text-[var(--color-text-secondary)] border border-[var(--color-border)]"}`}
            >
              {f.replace("_", " ")}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : events.length === 0 ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">No events to review</p>
      ) : (
        <div className="space-y-3">
          {events.map((ev) => (
            <a
              key={ev.id}
              href={`/admin/review/${ev.id}`}
              className="block bg-white rounded-xl border border-[var(--color-border)] p-4 hover:shadow-sm transition-shadow"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                        ev.review_status === "needs_review"
                          ? "bg-amber-100 text-amber-700"
                          : ev.review_status === "auto_resolved"
                            ? "bg-green-100 text-green-700"
                            : "bg-blue-100 text-blue-700"
                      }`}
                    >
                      {ev.review_status}
                    </span>
                    <span className="text-xs text-[var(--color-text-muted)]">{ev.source}</span>
                  </div>
                  <h3 className="font-medium text-sm truncate">{ev.title}</h3>
                  {ev.raw_date_text && (
                    <p className="text-xs text-[var(--color-text-muted)] mt-1 truncate">
                      Raw: {ev.raw_date_text}
                    </p>
                  )}
                </div>
                <div className="text-right text-xs text-[var(--color-text-muted)] shrink-0">
                  <p>{formatSGT(ev.start_time)}</p>
                  {ev.end_time && <p>to {formatSGT(ev.end_time)}</p>}
                </div>
              </div>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
