import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "@/app/home-client";
import { EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Workshops in Singapore This Week",
  description:
    "Find workshops and classes happening in Singapore this week — cooking, art, coding, crafts, fitness and more. Learn something new.",
  openGraph: {
    title: "Workshops in Singapore This Week",
    description:
      "Find workshops and classes happening in Singapore this week — cooking, art, coding, crafts, fitness and more.",
  },
};

export default async function WorkshopsPage() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const { data, count } = await getEvents(supabase, {
      date: "week",
      category: "workshops",
      limit: 200,
    });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <EventListJsonLd events={initialEvents} pageTitle="Workshops in Singapore This Week" />
      <HomeClient
        initialEvents={initialEvents}
        initialCount={initialCount}
        initialDate="week"
        initialCategory="workshops"
      />
    </>
  );
}
