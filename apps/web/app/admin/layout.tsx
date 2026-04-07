"use client";

import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setLoading(false);
      if (!data.user && pathname !== "/admin/login") {
        router.push("/admin/login");
      }
    });
  }, [pathname, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--color-surface)] flex items-center justify-center">
        <p className="text-[var(--color-text-muted)]">Loading...</p>
      </div>
    );
  }

  if (!user && pathname !== "/admin/login") return null;

  // Login page gets no nav
  if (pathname === "/admin/login") return <>{children}</>;

  return (
    <div className="min-h-screen bg-[var(--color-surface)]">
      <nav className="bg-white border-b border-[var(--color-border)] px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <a
            href="/"
            className="font-[family-name:var(--font-display)] font-bold text-xl text-[var(--color-orange)]"
          >
            SGtoday
          </a>
          <span className="text-xs font-medium px-2 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
            Admin
          </span>
        </div>
        <div className="flex items-center gap-6 text-sm font-medium">
          <a
            href="/admin/review"
            className={`transition-colors ${pathname.startsWith("/admin/review") ? "text-[var(--color-orange)]" : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
          >
            Review
          </a>
          <a
            href="/admin/rules"
            className={`transition-colors ${pathname === "/admin/rules" ? "text-[var(--color-orange)]" : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"}`}
          >
            Rules
          </a>
          <button
            onClick={() => supabase.auth.signOut().then(() => router.push("/admin/login"))}
            className="text-[var(--color-text-muted)] hover:text-red-500 transition-colors cursor-pointer"
          >
            Logout
          </button>
        </div>
      </nav>
      <main className="max-w-[1200px] mx-auto px-6 py-8">{children}</main>
    </div>
  );
}
