"use client";

import { useTranslations } from "next-intl";
import type { Event } from "@sg-today/types";
import { ExhibitionCard } from "@/components/exhibition-card";
import { EXHIBITION_TYPE_META, type ExhibitionType } from "@/lib/exhibition-types";

export function TypeSection({
  type,
  events,
  now,
  showStatus,
}: {
  type: ExhibitionType;
  events: Event[];
  now: Date;
  showStatus: boolean;
}) {
  const t = useTranslations("exhibitions");
  if (events.length === 0) return null;
  const meta = EXHIBITION_TYPE_META[type];
  const label = t(meta.labelKey as Parameters<typeof t>[0]);
  return (
    <section id={meta.slug} className="mb-10" aria-label={label}>
      <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <div className="inline-flex items-baseline gap-1.5">
          <span aria-hidden className="text-lg">
            {meta.emoji}
          </span>
          <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
            {label}
          </h2>
        </div>
        <p className="text-sm text-[var(--color-text-muted)]">
          {t("typeVenues", { count: events.length })}
        </p>
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {events.map((e) => (
          <ExhibitionCard
            key={e.id}
            event={e}
            now={now}
            showStatus={showStatus}
            variant="grid"
            bordered={false}
          />
        ))}
      </div>
    </section>
  );
}
