import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Family Events in Singapore Today",
  description:
    "Find family-friendly events happening in Singapore today — kids activities, nature walks, storytelling, workshops, science fairs and more. Fun for all ages.",
  openGraph: {
    title: "Family Events in Singapore Today",
    description:
      "Find family-friendly events happening in Singapore today — kids activities, nature walks, storytelling, workshops, science fairs and more.",
  },
};

export default async function FamilyPage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, {
      date: "today",
      category: "family",
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Family Events in Singapore Today" />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="today"
        initialCategory="family"
      />
    </>
  );
}
