"use client";

import { trackEvent } from "@sg-today/analytics";
import type { ReactNode } from "react";

export function FaqDetails({
  id,
  question,
  children,
}: {
  id: string;
  question: string;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      className="group scroll-mt-20 bg-white rounded-xl border border-[var(--color-border)] open:border-[var(--color-orange)]/40 transition-colors"
      onToggle={(e) => {
        if (e.currentTarget.open) {
          trackEvent("faq_expand", { question_id: id });
        }
      }}
    >
      <summary className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer text-sm font-medium list-none [&::-webkit-details-marker]:hidden">
        <span>{question}</span>
        <span
          aria-hidden
          className="text-[var(--color-text-muted)] text-lg leading-none transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="px-4 pb-4 pt-1 text-sm text-[var(--color-text-secondary)] leading-relaxed">
        {children}
      </div>
    </details>
  );
}
