"use client";

import { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import type { Event, DateFilter } from "@sg-today/types";
import { trackEvent } from "@sg-today/analytics";
import { getOpenStatus, type OpenStatus } from "@/lib/museum-hours";
import { isAllDayEvent } from "@/lib/event-utils";

type Entry = { event: Event; status: OpenStatus };

const STATUS_ORDER: Record<OpenStatus, number> = {
  open: 0,
  closing_soon: 1,
  opening_soon: 2,
  closed: 3,
};

const FEATURED_COUNT = 3;
const VISIBLE_LIST_COUNT = 6;

export function OpenToday({
  events,
  mockNow,
  dateFilter = "today",
}: {
  events: Event[];
  mockNow?: Date;
  dateFilter?: DateFilter;
}) {
  const [tick, setTick] = useState(0);
  const showStatus = dateFilter === "today";

  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 600_000);
    return () => clearInterval(interval);
  }, []);

  const { sorted, openCount } = useMemo(() => {
    const allDay = events.filter((e) => isAllDayEvent(e));
    const withStatus: Entry[] = allDay.map((e) => ({
      event: e,
      status: getOpenStatus(e.title, e.source_url, e.description, mockNow, e.venue?.name),
    }));
    const s = showStatus
      ? [...withStatus].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
      : withStatus;
    return { sorted: s, openCount: s.filter((x) => x.status === "open").length };
  }, [events, tick, mockNow, showStatus]);

  if (sorted.length === 0) return null;

  const featured = sorted.slice(0, FEATURED_COUNT);
  const rest = sorted.slice(FEATURED_COUNT);
  const visibleRest = rest.slice(0, VISIBLE_LIST_COUNT);
  const collapsedRest = rest.slice(VISIBLE_LIST_COUNT);

  return (
    <section className="mb-12" aria-label="Exhibitions and Attractions">
      <header className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <div className="inline-flex items-baseline gap-1.5">
          <h2 className="font-[family-name:var(--font-display)] font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--color-text-primary)]">
            Exhibitions &amp; Attractions
          </h2>
          <span aria-hidden className="text-lg sm:text-xl">
            🏛️
          </span>
        </div>
        {showStatus ? (
          <p className="text-sm text-[var(--color-text-muted)]">
            {openCount > 0
              ? `${openCount} of ${sorted.length} open now`
              : `${sorted.length} attractions · all closed for today`}
          </p>
        ) : (
          <p className="text-sm text-[var(--color-text-muted)]">{sorted.length} ongoing</p>
        )}
      </header>

      <FeaturedGrid featured={featured} showStatus={showStatus} />

      {rest.length > 0 && (
        <>
          <RestList entries={visibleRest} showStatus={showStatus} startIndex={FEATURED_COUNT} />
          {collapsedRest.length > 0 && (
            <details className="group mt-2">
              <summary className="cursor-pointer list-none inline-flex items-center gap-1.5 px-3 py-2 -ml-3 rounded-md text-sm font-semibold text-[var(--color-orange)] hover:bg-[var(--color-surface-warm)] transition-colors">
                <span className="group-open:hidden">Show {collapsedRest.length} more</span>
                <span className="hidden group-open:inline">Show fewer</span>
                <Chevron />
              </summary>
              <div className="mt-2">
                <RestList
                  entries={collapsedRest}
                  showStatus={showStatus}
                  startIndex={FEATURED_COUNT + VISIBLE_LIST_COUNT}
                />
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}

function FeaturedGrid({ featured, showStatus }: { featured: Entry[]; showStatus: boolean }) {
  if (featured.length === 0) return null;
  return (
    <div className="grid grid-cols-2 grid-rows-2 sm:grid-cols-3 gap-3 mb-3">
      {featured.map((entry, idx) => (
        <FeaturedCard
          key={entry.event.id}
          entry={entry}
          hero={idx === 0}
          idx={idx}
          showStatus={showStatus}
        />
      ))}
    </div>
  );
}

function FeaturedCard({
  entry: { event, status },
  hero,
  idx,
  showStatus,
}: {
  entry: Entry;
  hero: boolean;
  idx: number;
  showStatus: boolean;
}) {
  const dimmed = showStatus && status === "closed";
  const opacity = dimmed
    ? "opacity-60 hover:opacity-90"
    : showStatus && status === "opening_soon"
      ? "opacity-80 hover:opacity-100"
      : "";

  return (
    <a
      href={event.source_url || event.ticket_url || "#"}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() =>
        trackEvent("exhibition_card_click", {
          event_title: event.title,
          event_source: event.source,
          is_free: event.is_free,
          open_status: status,
        })
      }
      className={`group relative flex flex-col rounded-2xl overflow-hidden bg-white border border-[var(--color-border)] hover:shadow-lg hover:-translate-y-0.5 transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${opacity} ${
        hero ? "col-span-2 sm:row-span-2" : ""
      }`}
    >
      <div
        className={`relative overflow-hidden bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)] ${
          hero ? "aspect-[16/10] sm:aspect-auto sm:flex-1" : "aspect-[4/3]"
        }`}
      >
        {event.image_url ? (
          <Image
            src={event.image_url}
            alt={event.title}
            fill
            sizes={hero ? "(min-width: 640px) 600px, 100vw" : "(min-width: 640px) 280px, 50vw"}
            quality={55}
            priority={idx < 3}
            loading={idx < 3 ? "eager" : "lazy"}
            className="object-cover group-hover:scale-[1.03] transition-transform motion-reduce:transition-none duration-500"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-4xl opacity-15">
            🎨
          </div>
        )}

        {showStatus && <FeaturedStatusBadge status={status} />}

        {event.is_free && (
          <span className="absolute top-3 right-3 px-2 py-1 rounded-full bg-[var(--color-orange)] text-white text-[10px] font-bold uppercase tracking-wider shadow-sm">
            Free
          </span>
        )}
      </div>

      <div className={`p-3 sm:p-4 ${hero ? "sm:p-5" : ""}`}>
        <h3
          className={`font-semibold leading-snug line-clamp-2 text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors ${
            hero ? "text-base sm:text-lg" : "text-sm"
          }`}
        >
          {event.title}
        </h3>
        <p className="text-[11px] sm:text-xs text-[var(--color-text-muted)] mt-1 truncate">
          {event.venue?.name || "Singapore"}
        </p>
      </div>
    </a>
  );
}

function FeaturedStatusBadge({ status }: { status: OpenStatus }) {
  if (status === "open") {
    return (
      <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/95 backdrop-blur-sm shadow-sm text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inset-0 rounded-full bg-emerald-500 animate-ping motion-reduce:animate-none opacity-60" />
          <span className="relative h-1.5 w-1.5 rounded-full bg-emerald-500" />
        </span>
        Open
      </span>
    );
  }
  if (status === "closing_soon") {
    return (
      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-amber-50/95 backdrop-blur-sm text-[11px] font-semibold uppercase tracking-wide text-amber-700 shadow-sm">
        Closing soon
      </span>
    );
  }
  if (status === "opening_soon") {
    return (
      <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-blue-50/95 backdrop-blur-sm text-[11px] font-semibold uppercase tracking-wide text-blue-700 shadow-sm">
        Opening soon
      </span>
    );
  }
  return (
    <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-sm text-[11px] font-semibold uppercase tracking-wide text-white">
      Closed
    </span>
  );
}

function RestList({
  entries,
  showStatus,
  startIndex,
}: {
  entries: Entry[];
  showStatus: boolean;
  startIndex: number;
}) {
  if (entries.length === 0) return null;
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 sm:gap-x-8" role="list">
      {entries.map((entry, i) => (
        <ListRow key={entry.event.id} entry={entry} showStatus={showStatus} idx={startIndex + i} />
      ))}
    </ul>
  );
}

function ListRow({
  entry: { event, status },
  showStatus,
  idx,
}: {
  entry: Entry;
  showStatus: boolean;
  idx: number;
}) {
  const dimmed = showStatus && status === "closed";

  return (
    <li className="border-b border-[var(--color-border)] last:border-b-0">
      <a
        href={event.source_url || event.ticket_url || "#"}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() =>
          trackEvent("exhibition_card_click", {
            event_title: event.title,
            event_source: event.source,
            is_free: event.is_free,
            open_status: status,
          })
        }
        className={`group flex items-center gap-3 py-3 ${dimmed ? "opacity-55 hover:opacity-90" : ""}`}
      >
        <div className="relative w-14 h-14 shrink-0 rounded-lg overflow-hidden bg-gradient-to-br from-[var(--color-surface)] to-[var(--color-surface-warm)]">
          {event.image_url ? (
            <Image
              src={event.image_url}
              alt={event.title}
              fill
              sizes="56px"
              quality={50}
              loading={idx < 9 ? "eager" : "lazy"}
              className="object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-lg opacity-25">
              🎨
            </div>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <h4 className="text-sm font-medium leading-snug truncate text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)] transition-colors">
            {event.title}
          </h4>
          <p className="text-xs text-[var(--color-text-muted)] truncate mt-0.5">
            <span>{event.venue?.name || "Singapore"}</span>
            {event.is_free && (
              <>
                <span className="mx-1.5 text-[var(--color-text-muted)]/60" aria-hidden>
                  ·
                </span>
                <span className="font-semibold text-[var(--color-orange)]">Free</span>
              </>
            )}
          </p>
        </div>

        {showStatus && <ListStatusGlyph status={status} />}
      </a>
    </li>
  );
}

function ListStatusGlyph({ status }: { status: OpenStatus }) {
  if (status === "open") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inset-0 rounded-full bg-emerald-500 animate-ping motion-reduce:animate-none opacity-60" />
          <span className="relative h-1.5 w-1.5 rounded-full bg-emerald-500" />
        </span>
        Open
      </span>
    );
  }
  if (status === "closing_soon") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-700">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Closing soon
      </span>
    );
  }
  if (status === "opening_soon") {
    return (
      <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
        <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
        Opening soon
      </span>
    );
  }
  return (
    <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
      Closed
    </span>
  );
}

function Chevron() {
  return (
    <svg
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="transition-transform group-open:rotate-180 motion-reduce:transition-none"
      aria-hidden
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}
