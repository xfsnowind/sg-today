import Link from "next/link";
import type { Metadata } from "next";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = {
  title: "Contact",
  description:
    "Get in touch with SG Today — general feedback, bug reports, partnership inquiries, and data source / takedown requests.",
};

export default function ContactPage() {
  return (
    <div className="min-h-screen bg-[var(--color-surface)] px-4 py-12">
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
            For data source / takedown requests, please pick &quot;Data source / takedown&quot;
            below — we review those within 48 hours. For event-specific issues use the flag icon on
            the event card.
          </p>
        </div>

        <ContactForm />

        <div className="mt-6 text-xs text-[var(--color-text-muted)] text-center">
          You can also email{" "}
          <a href="mailto:ops@sgtoday.sg" className="underline">
            ops@sgtoday.sg
          </a>{" "}
          directly.
        </div>
      </div>
    </div>
  );
}
