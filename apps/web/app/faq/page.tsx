import Link from "next/link";
import type { Metadata } from "next";
import { FAQ_SECTIONS } from "./faq-data";
import { Footer } from "@/components/footer";

export const metadata: Metadata = {
  title: "FAQ",
  description:
    "Frequently asked questions about SG Today — for visitors, venues and organisers (including takedown requests), and partners.",
};

export default function FaqPage() {
  return (
    <div className="min-h-screen bg-[var(--color-surface)] flex flex-col">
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
            Read on for the questions we hear most often. Anchor links work — share{" "}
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
                  <details
                    key={item.id}
                    id={item.id}
                    className="group bg-white rounded-xl border border-[var(--color-border)] open:border-[var(--color-orange)]/40 transition-colors"
                  >
                    <summary className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer text-sm font-medium list-none [&::-webkit-details-marker]:hidden">
                      <span>{item.question}</span>
                      <span
                        aria-hidden
                        className="text-[var(--color-text-muted)] text-lg leading-none transition-transform group-open:rotate-45"
                      >
                        +
                      </span>
                    </summary>
                    <div className="px-4 pb-4 pt-1 text-sm text-[var(--color-text-secondary)] leading-relaxed">
                      {item.answer}
                    </div>
                  </details>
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
            and we will reply within 48 hours on weekdays.
          </div>
        </div>
      </div>
      <Footer />
    </div>
  );
}
