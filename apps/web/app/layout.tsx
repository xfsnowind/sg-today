import type { ReactNode } from "react";

// Root layout is a passthrough: <html>/<body>, fonts, JSON-LD, GA4, Nav,
// and the consent-default <script> all live in `app/[locale]/layout.tsx`
// because every public route now goes through the [locale] segment via
// next-intl middleware. A non-localized 404 (e.g. requests outside the
// matcher) falls back to `app/not-found.tsx`, which renders its own
// `<html>/<body>` shell.
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
