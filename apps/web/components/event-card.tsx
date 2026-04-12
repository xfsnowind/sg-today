"use client";

import type { Event } from "@sg-today/types";
import { CATEGORY_GRADIENTS } from "@sg-today/types";

function handleShare(e: React.MouseEvent, event: Event) {
  e.preventDefault();
  e.stopPropagation();
  const url = event.source_url ?? `https://sgtoday.sg/?q=${encodeURIComponent(event.title)}`;
  const text = `${event.title}\n${url}`;
  if (typeof navigator !== "undefined" && navigator.share) {
    void navigator.share({ title: event.title, text, url });
  } else {
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  }
}

const CATEGORY_ICONS: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  free: "🆓",
  workshops: "🎓",
};

// Sources that DON'T reliably provide specific times — midnight UTC means "no time"
// Sources where midnight UTC means "no time available" (not a real 8am event)
const NO_TIME_SOURCES = new Set(["esplanade", "natgallery", "sportshub", "visitsg", "onepa"]);

function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}

function formatTime(
  startStr: string,
  endStr: string | null | undefined,
  source: string,
): string | null {
  const startDate = new Date(startStr);
  const now = new Date();

  // If midnight UTC from a no-time source or unenriched SISTIC → don't display time
  if (isMidnightUtc(startStr)) {
    if (NO_TIME_SOURCES.has(source)) return null;
    if (source === "sistic") return null; // SISTIC midnight = unenriched, no real time
  }

  const timeFmt = (s: string) =>
    new Date(s).toLocaleTimeString("en-SG", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Singapore",
    });

  const dateFmt = (s: string) =>
    new Date(s).toLocaleDateString("en-SG", {
      weekday: "short",
      day: "numeric",
      month: "short",
      timeZone: "Asia/Singapore",
    });

  const eventDay = startDate.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });
  const todayDay = now.toLocaleDateString("en-SG", { timeZone: "Asia/Singapore" });

  // For long-running events (start_time in the past), don't show the start date
  // They are "happening now" — just show the daily time
  const isLongRunning = startDate.getTime() < now.getTime() - 86400000; // started > 1 day ago
  const isFutureDate = eventDay !== todayDay && !isLongRunning;
  const datePrefix = isFutureDate ? `${dateFmt(startStr)} · ` : "";

  const startTime = timeFmt(startStr);
  // Only show end_time as range if it's a real time (not midnight UTC = date-only marker)
  if (endStr && !isMidnightUtc(endStr)) {
    const endTime = timeFmt(endStr);
    if (endTime !== startTime) return `${datePrefix}${startTime} – ${endTime}`;
  }
  return `${datePrefix}${startTime}`;
}

function isNew(createdAt: string): boolean {
  return Date.now() - new Date(createdAt).getTime() < 86400000;
}

export function EventCard({ event }: { event: Event }) {
  const sold = event.is_sold_out;
  const href = event.source_url ?? event.ticket_url ?? "#";
  const cat = event.category[0] ?? "arts";
  const gradient = CATEGORY_GRADIENTS[cat] ?? ["#f0e8ff", "#e8f0ff"];
  const icon = CATEGORY_ICONS[cat] ?? "📅";

  let priceText = "";
  if (sold) priceText = "Sold Out";
  else if (event.is_free || event.price_min === 0) priceText = "Free";
  else if (event.price_min != null) {
    priceText =
      event.price_max && event.price_max !== event.price_min
        ? `$${event.price_min}–$${event.price_max}`
        : `$${event.price_min}`;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`group flex gap-5 p-4 rounded-xl transition-all duration-200 ${
        sold ? "opacity-70 grayscale-[30%]" : "hover:bg-[var(--color-surface)] cursor-pointer"
      }`}
    >
      {/* Image — left side */}
      <div className="relative w-[160px] h-[115px] min-[640px]:w-[220px] min-[640px]:h-[150px] rounded-xl overflow-hidden flex-shrink-0">
        {event.image_url ? (
          <img
            src={event.image_url}
            alt=""
            loading="lazy"
            className={`w-full h-full object-cover transition-transform duration-300 ${
              sold ? "" : "group-hover:scale-105"
            }`}
          />
        ) : (
          <div
            className="w-full h-full flex items-center justify-center"
            style={{ background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})` }}
          >
            <span className="text-3xl opacity-20">{icon}</span>
          </div>
        )}

        {/* Badge on image */}
        {(event.is_free || event.price_min === 0) && (
          <span className="absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/90 text-white">
            Free
          </span>
        )}
        {sold && (
          <span className="absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full bg-gray-800/70 text-white">
            Sold Out
          </span>
        )}
        {!event.is_free && event.price_min !== 0 && !sold && isNew(event.created_at) && (
          <span className="absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full bg-violet-500/90 text-white">
            New
          </span>
        )}
      </div>

      {/* Info — right side */}
      <div className="flex-1 min-w-0 flex flex-col justify-center">
        {/* Time + Price row */}
        <div className="flex items-center justify-between gap-2 mb-1">
          {formatTime(event.start_time, event.end_time, event.source) ? (
            <span className="font-[family-name:var(--font-display)] text-sm font-semibold text-[var(--color-orange)] tracking-wide border-l-2 border-[var(--color-orange)] pl-2">
              {formatTime(event.start_time, event.end_time, event.source)}
            </span>
          ) : (
            <span />
          )}
          {priceText && (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                sold
                  ? "bg-gray-100 text-gray-400"
                  : event.is_free || event.price_min === 0
                    ? "bg-emerald-50 text-emerald-600"
                    : "bg-amber-50 text-amber-700"
              }`}
            >
              {priceText}
            </span>
          )}
        </div>

        {/* Title */}
        <h3
          className={`font-[family-name:var(--font-display)] font-bold text-[17px] leading-snug line-clamp-2 ${
            sold
              ? "text-[var(--color-text-muted)]"
              : "text-[var(--color-text-primary)] group-hover:text-[var(--color-orange)]"
          } transition-colors`}
        >
          {event.title}
        </h3>

        {/* Venue */}
        <p className="text-[13px] text-[var(--color-text-muted)] mt-1.5 truncate">
          📍{" "}
          {event.venue?.name ||
            (event.description?.startsWith("📍")
              ? event.description.split("—")[0].replace("📍", "").trim()
              : "Singapore")}
        </p>

        {/* Category tags + share */}
        <div className="flex items-center justify-between mt-1.5">
          {event.category.length > 0 ? (
            <div className="flex gap-1.5">
              {event.category.slice(0, 3).map((c) => (
                <span
                  key={c}
                  className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)]"
                >
                  {c}
                </span>
              ))}
            </div>
          ) : (
            <span />
          )}
          <button
            onClick={(e) => handleShare(e, event)}
            aria-label="Share event"
            className="opacity-0 group-hover:opacity-60 hover:!opacity-100 transition-opacity p-1 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)]"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
          </button>
        </div>
      </div>
    </a>
  );
}
