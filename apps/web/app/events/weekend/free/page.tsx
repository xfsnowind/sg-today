import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Free Things to Do in Singapore This Weekend",
  description:
    "Find free events and activities in Singapore this weekend — outdoor festivals, museum open days, community events, parks and more. No spending required.",
  openGraph: {
    title: "Free Things to Do in Singapore This Weekend",
    description:
      "Find free events and activities in Singapore this weekend — outdoor festivals, museum open days, community events, parks and more.",
  },
};

export default async function WeekendFreePage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, {
      date: "weekend",
      category: "free",
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd
        events={initialEvents}
        pageTitle="Free Things to Do in Singapore This Weekend"
      />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="weekend"
        initialCategory="free"
      />
    </>
  );
}
