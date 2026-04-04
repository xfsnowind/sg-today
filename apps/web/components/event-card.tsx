import type { Event } from "@sg-today/types";
import { CATEGORY_GRADIENTS } from "@sg-today/types";

const CATEGORY_ICONS: Record<string, string> = {
  music: "🎵", food: "🍜", arts: "🎨", sports: "⚽",
  family: "👨‍👩‍👧", free: "🆓", workshops: "🎓",
};

function formatTime(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString("en-SG", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore",
  });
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

  // Price label
  let priceText = "";
  if (sold) priceText = "Sold Out";
  else if (event.is_free) priceText = "Free";
  else if (event.price_min != null) {
    priceText = event.price_max && event.price_max !== event.price_min
      ? `$${event.price_min}–$${event.price_max}`
      : `$${event.price_min}`;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`group relative block rounded-2xl overflow-hidden transition-all duration-300 ${
        sold ? "opacity-45 cursor-default" : "hover:-translate-y-1 hover:shadow-2xl hover:shadow-black/10 cursor-pointer"
      }`}
      style={{ aspectRatio: "4/3" }}
    >
      {/* Image or gradient placeholder */}
      {event.image_url ? (
        <img
          src={event.image_url}
          alt=""
          loading="lazy"
          className={`absolute inset-0 w-full h-full object-cover transition-transform duration-500 ${
            sold ? "" : "group-hover:scale-105"
          }`}
        />
      ) : (
        <div className="absolute inset-0" style={{ background: `linear-gradient(135deg, ${gradient[0]}, ${gradient[1]})` }}>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-5xl opacity-15">{icon}</span>
          </div>
        </div>
      )}

      {/* Gradient overlay — softer, more refined */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />

      {/* Top badges */}
      <div className="absolute top-3 left-3 right-3 z-10 flex justify-between items-start">
        <div className="flex gap-1.5">
          {event.is_free && (
            <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/90 text-white backdrop-blur-sm">
              Free
            </span>
          )}
          {isNew(event.created_at) && !sold && (
            <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-violet-500/90 text-white backdrop-blur-sm">
              New
            </span>
          )}
          {sold && (
            <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-red-500/90 text-white backdrop-blur-sm">
              Sold Out
            </span>
          )}
        </div>
        {priceText && !event.is_free && !sold && (
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-black/40 text-white backdrop-blur-sm">
            {priceText}
          </span>
        )}
      </div>

      {/* Bottom content — clean, breathable */}
      <div className="absolute bottom-0 left-0 right-0 p-4 z-10">
        {/* Time */}
        <p className="font-[family-name:var(--font-display)] text-xs font-semibold text-[var(--color-orange)] mb-1 tracking-wide">
          {formatTime(event.start_time)}
        </p>

        {/* Title — larger, cleaner */}
        <h3 className={`font-[family-name:var(--font-display)] font-bold text-base leading-snug line-clamp-2 mb-1.5 ${
          sold ? "text-white/50" : "text-white"
        }`}>
          {event.title}
        </h3>

        {/* Venue — subtle */}
        <p className="text-[11px] text-white/50 tracking-wide">
          {event.venue?.name ?? "Singapore"}
        </p>
      </div>
    </a>
  );
}
