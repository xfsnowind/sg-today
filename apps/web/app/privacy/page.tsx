import Link from "next/link";
import type { Metadata } from "next";
import { Footer } from "@/components/footer";
import { StaticBreadcrumbJsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "How SG Today handles analytics and form data — PDPA-compliant, no marketing emails, no third-party data sharing, anonymised GA4 only.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
      <StaticBreadcrumbJsonLd
        items={[
          { name: "Home", url: "https://sgtoday.sg" },
          { name: "Privacy", url: "https://sgtoday.sg/privacy" },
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

          <h1 className="text-3xl font-bold mt-4 mb-3">Privacy</h1>
          <p className="text-[var(--color-text-secondary)]">
            SG Today is a non-commercial event aggregator. We keep data collection to the minimum
            needed to run the site and respond to your messages. This page explains what we collect
            and how to reach us.
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">What we collect</h2>
          <p className="text-[var(--color-text-secondary)]">
            We use Google Analytics (GA4) to understand anonymized site usage — pages viewed,
            approximate region, device type. GA4 sets <code>_ga</code> and <code>_ga_*</code>{" "}
            cookies in your browser. We do not collect any personal information beyond what you
            choose to submit through our contact or feedback forms.
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">Cookies</h2>
          <ul className="list-disc pl-6 text-[var(--color-text-secondary)] space-y-1">
            <li>
              <code>_ga</code> / <code>_ga_*</code> — Google Analytics, used to distinguish
              anonymous visitors. Retained by Google for around 13 months.
            </li>
          </ul>

          <h2 className="text-xl font-semibold mt-10 mb-2">Forms</h2>
          <p className="text-[var(--color-text-secondary)]">
            When you fill in our contact or feedback forms, the email, optional name, and message
            are stored only so we can deliver the email to our inbox and reply to you. We do not use
            form submissions for marketing and do not share them with third parties.
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">Your rights</h2>
          <p className="text-[var(--color-text-secondary)]">
            Under Singapore PDPA you can ask to access, correct, or delete any personal data you
            have submitted. Email{" "}
            <a
              href="mailto:ops@sgtoday.sg"
              className="text-[var(--color-orange)] hover:underline font-medium"
            >
              ops@sgtoday.sg
            </a>{" "}
            and we will action the request within a reasonable time.
          </p>

          <h2 className="text-xl font-semibold mt-10 mb-2">Updates</h2>
          <p className="text-[var(--color-text-secondary)]">
            Last updated 2026-04-28. If we change anything material we will revise this page —
            please check back here for the current version.
          </p>
        </div>
      </div>
      <Footer />
    </div>
  );
}
