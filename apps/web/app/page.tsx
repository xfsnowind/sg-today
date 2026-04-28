import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Metadata } from "next";
import type { Event } from "@sg-today/types";
import HomeClient from "./home-client";
import { WebsiteJsonLd, EventListJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Things to Do in Singapore Today",
  description:
    "Find events happening in Singapore today — free activities, concerts, family fun, exhibitions and more. Updated daily from 20+ sources.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Things to Do in Singapore Today",
    description:
      "Find events happening in Singapore today — free activities, concerts, family fun, exhibitions and more.",
  },
};

export default async function Home() {
  let initialEvents: Event[] = [];
  let initialCount = 0;

  try {
    const supabase = getServerSupabase();
    const { data, count } = await getEvents(supabase, { date: "today", limit: 200 });
    initialEvents = data;
    initialCount = count;
  } catch {
    // Client will fetch on mount if server-side prefetch fails
  }

  return (
    <>
      <WebsiteJsonLd />
      <EventListJsonLd events={initialEvents} pageTitle="Things to Do in Singapore Today" />
      <HomeClient initialEvents={initialEvents} initialCount={initialCount} />
    </>
  );
}
