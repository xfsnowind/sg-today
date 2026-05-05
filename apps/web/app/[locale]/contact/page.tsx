import { Link } from "@/i18n/navigation";
import type { Metadata } from "next";
import { ContactForm } from "./contact-form";
import { Footer } from "@/components/footer";
import { BrowseAllNav } from "@/components/browse-all-nav";
import { StaticBreadcrumbJsonLd } from "@/components/json-ld";

// Cloudflare Pages requires non-static routes to declare edge runtime
// (next-on-pages does not support the Node serverless runtime). /contact reads
// searchParams (?category=...) so Next renders it dynamically.
export const runtime = "edge";

export const metadata: Metadata = {
  title: "Contact SG Today",
  description:
    "Reach us for feedback, bug reports, partnerships, press, or data-source / takedown requests. We reply within 48 hours on weekdays.",
  alternates: { canonical: "/contact" },
};

interface ContactPageProps {
  searchParams: Promise<{ category?: string }>;
}

export default async function ContactPage({ searchParams }: ContactPageProps) {
  const { category } = await searchParams;
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: "Home", url: "https://sgtoday.sg" },
          { name: "Contact", url: "https://sgtoday.sg/contact" },
        ]}
      />
      <div className="flex-1 px-4 py-12">
        <div className="max-w-xl mx-auto">
          <div className="mb-8">
            <Link
              href="/"
              className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
            >
              ← SG Today
            </Link>
            <h1 className="text-2xl font-bold mt-3 mb-1">Contact us</h1>
            <p className="text-[var(--color-text-secondary)] text-sm">
              For data-source or takedown requests, pick &quot;Data source / takedown&quot; below —
              we review those within 48 hours. For event-specific issues, tap the flag icon on the
              event card.
            </p>
          </div>

          <ContactForm initialCategory={category} />

          <div className="mt-6 text-xs text-[var(--color-text-muted)] text-center">
            You can also email{" "}
            <a href="mailto:ops@sgtoday.sg" className="underline">
              ops@sgtoday.sg
            </a>{" "}
            directly.
          </div>
        </div>
      </div>
      <BrowseAllNav />
      <Footer />
    </div>
  );
}
