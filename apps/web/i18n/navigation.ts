"use client";

import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

// Re-exports are locale-aware: <Link href="/about"> from a /zh page renders
// /zh/about. Site-internal <Link> imports must use this module instead of
// next/link going forward (Task 7).
//
// A client module, so a server component that renders <Link> gets the CLIENT
// Link, which reads the locale from the [locale] layout's
// NextIntlClientProvider. next-intl's server Link reads the request locale
// instead, and a prerendered page has no request: every <Link> a server
// component rendered on a /zh page pointed at the English page (#353).
export const { Link, usePathname, useRouter } = createNavigation(routing);
