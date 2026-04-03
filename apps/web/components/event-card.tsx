import type { Event } from "@sg-today/types";
import { CATEGORY_GRADIENTS } from "@sg-today/types";

const CATEGORY_ICONS: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  free: "🆓",
  workshops: "🎓",
};

function formatTime(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleTimeString("en-SG", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Singapore",
  });
}

function isNewEvent(createdAt: string): boolean {
  const created = new Date(createdAt).getTime();
  const now = Date.now();
  return now - created < 24 * 60 * 60 * 1000;
}

function getUrgencyBadge(event: Event): { label: string; color: string } | null {
  if (event.is_sold_out) return { label: "Sold Out", color: "bg-red-500" };
  if (event.is_free) return { label: "Free", color: "bg-teal-500" };
  if (isNewEvent(event.created_at)) return { label: "New", color: "bg-purple-500" };
  return null;
}

function getPriceBadge(event: Event): { label: string; color: string; strikethrough?: boolean } | null {
  if (event.is_sold_out) return { label: "Sold Out", color: "bg-red-500/80", strikethrough: true };
  if (event.is_free) return { label: "Free", color: "bg-teal-500/80" };
  if (event.price_min != null) {
    const price =
      event.price_max != null && event.price_max !== event.price_min
        ? `$${event.price_min}–$${event.price_max}`
        : `$${event.price_min}`;
    return { label: price, color: "bg-amber-500/80" };
  }
  return null;
}

interface EventCardProps {
  event: Event;
}

export function EventCard({ event }: EventCardProps) {
  const isSoldOut = event.is_sold_out;
  const href = event.source_url ?? event.ticket_url ?? "#";
  const urgency = getUrgencyBadge(event);
  const price = getPriceBadge(event);
  const primaryCategory = event.category[0] ?? "music";
  const gradient = CATEGORY_GRADIENTS[primaryCategory] ?? ["#f0e8ff", "#e8f0ff"];
  const categoryIcon = CATEGORY_ICONS[primaryCategory] ?? "🎵";

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`group relative block h-[200px] rounded-xl overflow-hidden transition-all duration-300 ${
        isSoldOut
          ? "opacity-50 cursor-default"
          : "hover:-translate-y-[3px] hover:shadow-xl cursor-pointer"
      }`}
    >
      {/* Image or placeholder layer */}
      {event.image_url ? (
        <img
          src={event.image_url}
          alt={event.title}
          className={`absolute inset-0 w-full h-full object-cover transition-transform duration-300 ${
            isSoldOut ? "" : "group-hover:scale-[1.06]"
          }`}
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})`,
          }}
        >
          {/* Diagonal line pattern */}
          <div
            className="absolute inset-0"
            style={{
              backgroundImage:
                "repeating-linear-gradient(45deg, transparent, transparent 10px, rgba(0,0,0,0.03) 10px, rgba(0,0,0,0.03) 11px)",
            }}
          />
          {/* Category emoji */}
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-[40px] opacity-20">{categoryIcon}</span>
          </div>
        </div>
      )}

      {/* Gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/88 via-black/35 to-black/8" />

      {/* Top-left badge (urgency) */}
      {urgency && (
        <div className={`absolute top-2.5 left-2.5 z-10 ${urgency.color} text-white text-[10px] font-bold px-2 py-0.5 rounded-full`}>
          {urgency.label}
        </div>
      )}

      {/* Top-right badge (price) */}
      {price && (
        <div className={`absolute top-2.5 right-2.5 z-10 ${price.color} text-white text-[10px] font-bold px-2 py-0.5 rounded-full ${price.strikethrough ? "line-through" : ""}`}>
          {price.label}
        </div>
      )}

      {/* Bottom content overlay */}
      <div className="absolute bottom-0 left-0 right-0 p-3.5 z-10 flex flex-col gap-1">
        {/* Time */}
        <span className="font-[family-name:var(--font-display)] font-bold text-[11px] text-[var(--color-orange)]">
          {formatTime(event.start_time)}
        </span>

        {/* Title */}
        <h3
          className={`font-[family-name:var(--font-display)] font-bold text-[15px] leading-tight line-clamp-2 ${
            isSoldOut ? "text-white/60" : "text-white"
          }`}
        >
          {event.title}
        </h3>

        {/* Venue */}
        <span className="text-[11px] text-white/60">
          📍 {event.venue?.name ?? "Singapore"}
        </span>

        {/* Category tags */}
        {event.category.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-0.5">
            {event.category.map((cat) => (
              <span
                key={cat}
                className="text-[9px] px-1.5 py-0.5 rounded-full bg-white/10 text-white/80"
              >
                {cat}
              </span>
            ))}
          </div>
        )}
      </div>
    </a>
  );
}
