import type { Metadata } from "next";
import { getEvents } from "@sg-today/supabase-client";
import { getServerSupabase } from "@/lib/supabase-server";
import type { Event } from "@sg-today/types";
import { ExhibitionsClient } from "./exhibitions-client";

export const dynamic = "force-static";
export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Exhibitions & Attractions in Singapore | SG Today",
  description:
    "Browse every exhibition, museum, garden, and attraction running in Singapore right now. Filter by free, family-friendly, indoor, or your visit dates. Updated daily.",
  alternates: { canonical: "https://sgtoday.sg/exhibitions" },
  openGraph: {
    title: "Exhibitions & Attractions in Singapore",
    description: "Every exhibition and attraction running right now in Singapore.",
    url: "https://sgtoday.sg/exhibitions",
    type: "website",
  },
};

export default async function ExhibitionsPage() {
  let initialEvents: Event[] = [];

  try {
    const supabase = getServerSupabase();
    const { data } = await getEvents(supabase, { date: "week", limit: 200 });
    initialEvents = data;
  } catch {
    // Client renders empty-state if SSG prefetch fails
  }

  return <ExhibitionsClient events={initialEvents} />;
}
