import Image, { type ImageLoader } from "next/image";
import { useTranslations } from "next-intl";
import { CATEGORY_GRADIENTS, type Event } from "@sg-today/types";
import { BADGE_KEY, BADGE_TONE } from "@/lib/concert-badge";
import type { CardBadge } from "@/lib/event-card-view";
import { CARD_IMAGE_QUALITY, CARD_IMAGE_SIZES_RESPONSIVE } from "@/lib/image-variants";

const CATEGORY_ICONS: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  workshops: "🎓",
};

// A release badge looks and reads as on the concert rail. The card's "sold out"
// is its own grey, shared with "ended".
const GREY = "bg-gray-800/70 text-white";
const BADGE_CLASS: Record<CardBadge, string> = {
  ...BADGE_TONE,
  ended: GREY,
  "sold-out": GREY,
  new: "bg-violet-500/90 text-white",
};
const BADGE_LABEL = { ...BADGE_KEY.eventCard, ended: "ended", new: "newBadge" } as const;

/** The picture on the card's left, or its category's icon on a gradient, with the badge on it. */
export function EventCardImage({
  event,
  badge,
  dimmed,
  priority,
  imageLoader,
}: {
  event: Event;
  badge: CardBadge | null;
  dimmed: boolean;
  priority: boolean;
  imageLoader?: ImageLoader;
}) {
  const t = useTranslations("eventCard");
  const category = event.category[0] ?? "arts";
  const [from, to] = CATEGORY_GRADIENTS[category] ?? ["#f0e8ff", "#e8f0ff"];

  return (
    <div className="relative w-[120px] h-[90px] min-[640px]:w-[220px] min-[640px]:h-[150px] rounded-xl overflow-hidden flex-shrink-0">
      {event.image_url?.startsWith("http") ? (
        <Image
          src={event.image_url}
          alt={event.title}
          fill
          loader={imageLoader}
          sizes={CARD_IMAGE_SIZES_RESPONSIVE}
          quality={CARD_IMAGE_QUALITY}
          priority={priority}
          loading={priority ? "eager" : "lazy"}
          className={`object-cover transition-transform motion-reduce:transition-none duration-300 ${
            dimmed ? "" : "group-hover:scale-105"
          }`}
        />
      ) : (
        <div
          className="w-full h-full flex items-center justify-center"
          style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
        >
          <span className="text-3xl opacity-20">{CATEGORY_ICONS[category] ?? "📅"}</span>
        </div>
      )}

      {badge && (
        <span
          className={`absolute top-1.5 left-1.5 text-[9px] font-semibold px-2 py-0.5 rounded-full ${BADGE_CLASS[badge]}`}
        >
          {t(BADGE_LABEL[badge])}
        </span>
      )}
    </div>
  );
}
