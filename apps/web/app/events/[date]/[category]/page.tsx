import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";
import { notFound } from "next/navigation";

const DATES = ["today", "tomorrow", "weekend", "week", "next-week"] as const;
const CATEGORIES = [
  "music",
  "arts",
  "food",
  "sports",
  "family",
  "free",
  "workshops",
  "others",
] as const;

type DateParam = (typeof DATES)[number];
type CategoryParam = (typeof CATEGORIES)[number];

const DATE_LABELS: Record<DateParam, string> = {
  today: "Today",
  tomorrow: "Tomorrow",
  weekend: "This Weekend",
  week: "This Week",
  "next-week": "Next Week",
};

const CATEGORY_LABELS: Record<CategoryParam, string> = {
  music: "Music & Nightlife",
  arts: "Arts & Culture",
  food: "Food & Drink",
  sports: "Sports & Fitness",
  family: "Family & Kids",
  free: "Free",
  workshops: "Workshops & Classes",
  others: "Other",
};

const CATEGORY_KEYWORDS: Record<CategoryParam, string> = {
  music: "concerts, live music, gigs, jazz, DJs, nightlife",
  arts: "exhibitions, galleries, theatre, dance, performances",
  food: "food festivals, markets, dining, tastings, cooking classes",
  sports: "fitness, runs, tournaments, outdoor activities, yoga",
  family: "kids activities, family fun, playgrounds, shows, workshops",
  free: "free events, community activities, museum visits, outdoor markets",
  workshops: "classes, workshops, learning, courses, masterclasses",
  others: "events, activities, happenings",
};

function isValidDate(d: string): d is DateParam {
  return DATES.includes(d as DateParam);
}

function isValidCategory(c: string): c is CategoryParam {
  return CATEGORIES.includes(c as CategoryParam);
}

export function generateStaticParams() {
  const params: { date: string; category: string }[] = [];
  for (const date of DATES) {
    for (const category of CATEGORIES) {
      params.push({ date, category });
    }
  }
  return params;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ date: string; category: string }>;
}): Promise<Metadata> {
  const { date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) return {};

  const dateLabel = DATE_LABELS[date];
  const catLabel = CATEGORY_LABELS[category];
  const keywords = CATEGORY_KEYWORDS[category];

  const title = `${catLabel} Events in Singapore ${dateLabel}`;
  const description = `Discover ${catLabel.toLowerCase()} events happening in Singapore ${dateLabel.toLowerCase()} — ${keywords}. Updated daily.`;

  return {
    title,
    description,
    openGraph: { title, description },
  };
}

export default async function DateCategoryPage({
  params,
}: {
  params: Promise<{ date: string; category: string }>;
}) {
  const { date, category } = await params;
  if (!isValidDate(date) || !isValidCategory(category)) notFound();

  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, {
      date,
      category,
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  const dateLabel = DATE_LABELS[date];
  const catLabel = CATEGORY_LABELS[category];
  const pageTitle = `${catLabel} Events in Singapore ${dateLabel}`;

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle={pageTitle} />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate={date}
        initialCategory={category}
      />
    </>
  );
}
