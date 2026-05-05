"use client";

import { useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";

const VISIBLE_LIMIT = 12;

export function RecentlyEnded({ events, now }: { events: Event[]; now: Date }) {
  const t = useTranslations("exhibitions");
  const past = events.filter((e) => e.end_time && new Date(e.end_time).getTime() < now.getTime());
  if (past.length === 0) return null;
  return (
    <details className="mt-12 border-t border-[var(--color-border)] pt-8">
      <summary className="cursor-pointer list-none inline-flex items-center gap-2 text-sm font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-orange)]">
        {t("recentlyEnded", { count: past.length })}
      </summary>
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-2 gap-3 opacity-60">
        {past.slice(0, VISIBLE_LIMIT).map((e) => (
          <ExhibitionCard
            key={e.id}
            event={e}
            now={now}
            variant="grid"
            bordered={false}
            placement="recently_ended"
          />
        ))}
      </div>
    </details>
  );
}
