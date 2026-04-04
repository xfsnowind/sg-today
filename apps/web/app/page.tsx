"use client";

import { useState, useCallback, useEffect } from "react";
import { createClient } from "@supabase/supabase-js";
import { getEvents } from "@sg-today/supabase-client";
import type { Event, DateFilter } from "@sg-today/types";
import { Nav } from "@/components/nav";
import { DatePills } from "@/components/date-pills";
import { CategoryTabs } from "@/components/category-tabs";
import { TimeSections } from "@/components/time-section";
import { LoadMore } from "@/components/load-more";
import { Footer } from "@/components/footer";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

const PAGE_SIZE = 200; // Load enough to cover all time-of-day sections

export default function Home() {
  const [events, setEvents] = useState<Event[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [date, setDate] = useState<DateFilter>("today");
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);

  const fetchEvents = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      const newOffset = reset ? 0 : offset;
      try {
        const { data, count } = await getEvents(supabase, {
          date,
          category: category === "all" ? undefined : category,
          search: search || undefined,
          offset: newOffset,
          limit: PAGE_SIZE,
        });
        if (reset) {
          setEvents(data);
          setOffset(PAGE_SIZE);
        } else {
          setEvents((prev) => [...prev, ...data]);
          setOffset(newOffset + PAGE_SIZE);
        }
        setTotalCount(count);
      } catch (err) {
        console.error("Failed to fetch events:", err);
      } finally {
        setLoading(false);
      }
    },
    [date, category, search, offset]
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    fetchEvents(true);
  }, [date, category, search]);

  return (
    <>
      <Nav onSearch={setSearch} />

      <div className="max-w-[1280px] mx-auto px-8 pt-7">
        <h1 className="font-[family-name:var(--font-display)] text-[42px] font-black leading-tight tracking-tight">
          What&apos;s on{" "}
          <span className="bg-gradient-to-r from-[var(--color-orange)] to-[var(--color-orange-light)] bg-clip-text text-transparent">
            today
          </span>
        </h1>
        <p className="text-[var(--color-text-secondary)] mt-1">
          {totalCount > 0 ? `${totalCount} events happening across Singapore` : "Discover events across Singapore"}
        </p>
      </div>

      <div className="max-w-[1280px] mx-auto px-8 pt-5 space-y-3">
        <DatePills active={date} onChange={setDate} />
        <CategoryTabs active={category} onChange={setCategory} />
      </div>

      <div className="max-w-[1280px] mx-auto px-8 pt-6">
        {events.length > 0 ? (
          <TimeSections events={events} />
        ) : loading ? (
          <p className="text-center text-[var(--color-text-muted)] py-20">Loading events...</p>
        ) : (
          <p className="text-center text-[var(--color-text-muted)] py-20">No events found</p>
        )}
      </div>

      {events.length < totalCount && (
        <div className="max-w-[1280px] mx-auto px-8">
          <LoadMore onClick={() => fetchEvents(false)} loading={loading} />
        </div>
      )}

      <Footer />
    </>
  );
}
