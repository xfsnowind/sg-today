/**
 * What the FAQ content is written with. The content itself is in
 * faq-data.en.tsx and faq-data.zh.tsx.
 */

import { Link } from "@/i18n/navigation";
import type { ReactNode } from "react";

export interface FaqItem {
  id: string;
  question: string;
  answer: ReactNode;
  plainAnswer: string;
}

export interface FaqSection {
  id: string;
  title: string;
  description?: string;
  items: FaqItem[];
}

export const ContactLink = ({ category, children }: { category?: string; children: ReactNode }) => (
  <Link
    href={category ? `/contact?category=${category}` : "/contact"}
    className="text-[var(--color-orange)] hover:underline font-medium"
  >
    {children}
  </Link>
);

export const ExtLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-[var(--color-orange)] hover:underline font-medium"
  >
    {children}
  </a>
);

export function findFaqItem(sections: readonly FaqSection[], id: string): FaqItem | undefined {
  for (const section of sections) {
    const found = section.items.find((i) => i.id === id);
    if (found) return found;
  }
  return undefined;
}
