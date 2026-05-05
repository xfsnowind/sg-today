import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { FAQ_SECTIONS } from "./faq-data";
import { Footer } from "@/components/footer";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { FaqDetails } from "@/components/faq-details";
import { FAQPageJsonLd, StaticBreadcrumbJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "FAQ — How SG Today Works",
  description:
    "How we collect events, our 6-hour refresh cadence, 48-hour takedown SLA, and how venues, partners and press can reach us.",
  alternates: { canonical: "/faq" },
};

export default function FaqPage() {
  const faqItems = FAQ_SECTIONS.flatMap((section) =>
    section.items.map((item) => ({
      id: item.id,
      question: item.question,
      plainAnswer: item.plainAnswer,
    })),
  );

  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <FAQPageJsonLd items={faqItems} />
      <StaticBreadcrumbJsonLd
        items={[
          { name: "Home", url: "https://sgtoday.sg" },
          { name: "FAQ", url: "https://sgtoday.sg/faq" },
        ]}
      />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-2xl mx-auto">
          <Link
            href="/"
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            ← SG Today
          </Link>

          <h1 className="text-3xl font-bold mt-4 mb-3">Frequently asked questions</h1>
          <p className="text-[var(--color-text-secondary)] mb-2">
            The questions we hear most often. Anchor links work — share{" "}
            <code className="text-xs bg-[var(--color-surface-warm)] px-1 py-0.5 rounded">
              sgtoday.sg/faq#takedown
            </code>{" "}
            to point a colleague straight to a specific answer.
          </p>
          <p className="text-sm text-[var(--color-text-muted)]">
            For background on who we are, see{" "}
            <Link href="/about" className="underline hover:text-[var(--color-orange)]">
              About
            </Link>
            . Still need help?{" "}
            <Link href="/contact" className="underline hover:text-[var(--color-orange)]">
              Contact us
            </Link>
            .
          </p>

          {FAQ_SECTIONS.map((section) => (
            <section key={section.id} className="mt-12">
              <h2 id={section.id} className="text-xl font-semibold mb-1">
                {section.title}
              </h2>
              {section.description && (
                <p className="text-sm text-[var(--color-text-muted)] mb-4">{section.description}</p>
              )}
              <div className="flex flex-col gap-2">
                {section.items.map((item) => (
                  <FaqDetails key={item.id} id={item.id} question={item.question}>
                    {item.answer}
                  </FaqDetails>
                ))}
              </div>
            </section>
          ))}

          <div className="mt-16 p-5 bg-[var(--color-surface-warm)] border border-[var(--color-border)] rounded-xl text-sm text-[var(--color-text-secondary)]">
            <strong>Couldn&apos;t find your answer?</strong>{" "}
            <Link
              href="/contact"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              Send us a message
            </Link>{" "}
            and we'll reply within 48 hours on weekdays.
          </div>
        </div>
      </div>
      <BrowseAllNav />
      <Footer />
    </div>
  );
}
