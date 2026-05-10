/**
 * Re-export from the English locale data file for backward compatibility.
 * New code should import from faq-data.en.tsx or faq-data.zh.tsx directly.
 */
export type { FaqItem, FaqSection } from "./faq-data.en";
export { FAQ_SECTIONS, findFaqItem } from "./faq-data.en";
