import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

// Re-exports are locale-aware: <Link href="/about"> from a /zh page renders
// /zh/about. Site-internal <Link> imports must use this module instead of
// next/link going forward (Task 7).
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
