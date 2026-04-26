import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About",
  description:
    "SG Today is a non-commercial Singapore event aggregator. Learn about our data sources, attribution practice, and how to request takedowns or partnerships.",
};

const DATA_SOURCES: Array<{ name: string; url: string }> = [
  { name: "Eventbrite", url: "https://www.eventbrite.com" },
  { name: "Meetup", url: "https://www.meetup.com" },
  { name: "SISTIC", url: "https://www.sistic.com.sg" },
  { name: "VisitSingapore (STB)", url: "https://www.visitsingapore.com" },
  { name: "Gardens by the Bay", url: "https://www.gardensbythebay.com.sg" },
  { name: "National Gallery Singapore", url: "https://www.nationalgallery.sg" },
  { name: "OnePA (People's Association)", url: "https://www.onepa.gov.sg" },
  { name: "NParks", url: "https://www.nparks.gov.sg" },
  { name: "Sentosa", url: "https://www.sentosa.com.sg" },
  { name: "The Kallang (Sports Hub)", url: "https://www.thekallang.com.sg" },
  { name: "Esplanade", url: "https://www.esplanade.com" },
  { name: "NLB (National Library Board)", url: "https://www.nlb.gov.sg" },
  {
    name: "Mandai (Singapore Zoo / Bird Paradise / River Wonders / Night Safari)",
    url: "https://www.mandai.com",
  },
  { name: "ActiveSG", url: "https://www.activesg.gov.sg" },
];

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-[var(--color-surface)] px-4 py-12">
      <div className="max-w-2xl mx-auto">
        <Link
          href="/"
          className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
        >
          ← SG Today
        </Link>

        <h1 className="text-3xl font-bold mt-4 mb-3">About SG Today</h1>
        <p className="text-[var(--color-text-secondary)]">
          SG Today is a <strong>non-commercial public-interest event aggregator</strong> for
          Singapore. We collect publicly listed events from official venues, ticketing platforms,
          and statutory boards, and present them on a single mobile-friendly page so locals and
          visitors can discover what is happening today.
        </p>

        <h2 className="text-xl font-semibold mt-10 mb-2">What we do</h2>
        <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
          <li>
            Aggregate factual event metadata (title, date, venue, short description) from public
            sources
          </li>
          <li>Always link back to the original source for tickets and full details</li>
          <li>Display events with attribution to the originating site</li>
          <li>Update event data daily</li>
        </ul>

        <h2 className="text-xl font-semibold mt-10 mb-2">What we do not do</h2>
        <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
          <li>We do not sell tickets or take payments</li>
          <li>We do not republish full event descriptions verbatim</li>
          <li>We do not host or rehost source images — they are linked from the source CDN</li>
          <li>
            We do not bypass authentication, rate limits, CAPTCHAs, or other technical measures
          </li>
          <li>We do not collect personal data from end-users beyond standard analytics</li>
        </ul>

        <h2 className="text-xl font-semibold mt-10 mb-2">Compliance posture</h2>
        <p className="text-[var(--color-text-secondary)]">
          Our scrapers identify themselves with a real User-Agent (
          <code className="text-xs bg-[var(--color-surface-warm)] px-1 py-0.5 rounded">
            SGToday/1.0 (+https://sgtoday.sg/about; ops@sgtoday.sg)
          </code>
          ), honour each source&apos;s <code className="text-xs">robots.txt</code>, rate-limit
          conservatively, and link back to every source. We respond to takedown and data-source
          inquiries within 48 hours.
        </p>

        <h2 className="text-xl font-semibold mt-10 mb-2">Data sources</h2>
        <p className="text-[var(--color-text-secondary)] mb-2">
          Events are sourced from the following public sites — each event card links back to its
          origin:
        </p>
        <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
          {DATA_SOURCES.map((s) => (
            <li key={s.name}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--color-orange)] underline-offset-2 hover:underline"
              >
                {s.name}
              </a>
            </li>
          ))}
        </ul>

        <h2 className="text-xl font-semibold mt-10 mb-2">Takedowns and partnerships</h2>
        <p className="text-[var(--color-text-secondary)]">
          If you operate one of the sources above and wish to request changes to how your data
          appears on SG Today — or to discuss a formal data-licensing partnership — please use our{" "}
          <Link href="/contact" className="text-[var(--color-orange)] hover:underline font-medium">
            Contact page
          </Link>{" "}
          and pick the &quot;Data source / takedown&quot; option, or email{" "}
          <a
            href="mailto:ops@sgtoday.sg"
            className="text-[var(--color-orange)] hover:underline font-medium"
          >
            ops@sgtoday.sg
          </a>
          .
        </p>

        <h2 className="text-xl font-semibold mt-10 mb-2">Acknowledgement</h2>
        <p className="text-[var(--color-text-secondary)] text-sm">
          Event titles, dates and descriptions remain the property of their respective sources. SG
          Today claims no ownership over source content; we provide directory/discovery
          functionality that complements (and links back to) the original publishers.
        </p>
      </div>
    </div>
  );
}
