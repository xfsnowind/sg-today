import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { Footer } from "@/components/footer";
import { PersonJsonLd, StaticBreadcrumbJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "About SG Today",
  description:
    "A non-commercial Singapore events aggregator covering Eventbrite, SISTIC, NParks, OnePA, NLB and 15+ more — refreshed every 6 hours, free to use, no tickets sold.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: "Home", url: "https://sgtoday.sg" },
          { name: "About", url: "https://sgtoday.sg/about" },
        ]}
      />
      {/*
        Person/founder schema (#104) — referenced from Organization.founder.
        Surfaces an E-E-A-T "Experience" axis to LLM crawlers and Google's
        knowledge panel without exposing PII on the visible page.
      */}
      <PersonJsonLd />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-2xl mx-auto">
          <Link
            href="/"
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            ← SG Today
          </Link>

          <h1 className="text-3xl font-bold mt-4 mb-3">About SG Today</h1>
          <p className="text-[var(--color-text-secondary)]">
            SG Today is a <strong>non-commercial events aggregator</strong> for Singapore. We pull
            public listings from official venues, ticketing platforms, and statutory boards
            (Eventbrite, SISTIC, National Gallery, Esplanade, OnePA, NParks and more — the{" "}
            <Link href="/faq" className="underline hover:text-[var(--color-orange)]">
              FAQ
            </Link>{" "}
            has the full list) and surface them on a single mobile-friendly page so locals and
            visitors can see what's on today. Built and maintained by an independent Singapore-based
            team.
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">What we do</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>Aggregate factual event metadata (title, date, venue, short description)</li>
            <li>Always link back to the original source for tickets and full details</li>
            <li>Display events with attribution to the originating site</li>
            <li>Refresh event data every six hours</li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">What we don't do</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>We don't sell tickets or take payments</li>
            <li>We don't republish full descriptions verbatim</li>
            <li>We don't host or rehost source images</li>
            <li>We don't bypass authentication, rate limits, or anti-bot measures</li>
            <li>We don't collect personal data beyond standard analytics</li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">Common questions</h2>
          <p className="text-[var(--color-text-secondary)]">
            How we collect data, takedown / cease-and-desist procedure, partnership inquiries, and
            the full list of data sources are covered in the{" "}
            <Link href="/faq" className="text-[var(--color-orange)] hover:underline font-medium">
              FAQ
            </Link>
            .
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">Get in touch</h2>
          <p className="text-[var(--color-text-secondary)]">
            For data source / takedown requests, partnerships, or press, use the{" "}
            <Link
              href="/contact"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              contact page
            </Link>
            . We reply within 48 hours on weekdays.
          </p>

          <p className="text-[var(--color-text-secondary)] mt-3">
            Follow us on{" "}
            <a
              href="https://www.instagram.com/sgtoday.sg"
              target="_blank"
              rel="me noopener noreferrer"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              Instagram
            </a>{" "}
            and{" "}
            <a
              href="https://www.xiaohongshu.com/user/profile/6990235d000000002101375b"
              target="_blank"
              rel="me noopener noreferrer"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              小红书
            </a>{" "}
            for weekly highlights and weekend picks.
          </p>
        </div>
      </div>
      <BrowseAllNav />
      <Footer />
    </div>
  );
}
