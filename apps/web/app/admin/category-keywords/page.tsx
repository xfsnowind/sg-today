"use client";

export const runtime = "edge";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin-fetch";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { ConfirmDialog } from "../confirm-dialog";

interface CategoryKeyword {
  id: string;
  keyword: string;
  category: string;
  source: string | null;
  match_scope: "title" | "description" | "both";
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  source_event_count: number;
  last_used_at: string | null;
  created_at: string;
}

type StatusFilter = "all" | "active" | "inactive";

/**
 * Rendered rows per page. The fetch stays an exhaustive count-driven walk (see
 * `loadRules`) — this only bounds how many cards the DOM carries at once, which
 * is what made a ~1,500-row list slow to open and impossible to scan.
 */
const PAGE_SIZE_OPTIONS = [50, 100, 200] as const;
const DEFAULT_PAGE_SIZE = 50;

export default function AdminCategoryKeywordsPage() {
  const [rules, setRules] = useState<CategoryKeyword[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  // Pending destructive action, rendered by <ConfirmDialog>. Holds the row so
  // the dialog can name WHICH one is about to be deleted.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; label: string } | null>(null);
  // Inline failure notice — replaces alert(), which blocked the thread and
  // rendered as browser chrome.
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    loadRules();
  }, []);

  async function loadRules() {
    setLoading(true);
    // Paged: PostgREST clamps every response at db-max-rows (1000), so the
    // previous single un-paged select showed 1,000 of 1,491 rows and silently
    // hid 491 — including from the "N total" counter, which read like a complete
    // number. Admins can't review or delete a rule that never renders.
    const { rows, truncated } = await fetchAllRows<CategoryKeyword>(async (from, to) => {
      const { data, count } = await getSupabase()
        .from("category_keywords")
        .select("*", { count: "exact" })
        .order("source")
        .order("priority", { ascending: false })
        .range(from, to);
      return { rows: (data ?? []) as CategoryKeyword[], count: count ?? null };
    });
    if (truncated) {
      console.warn("[admin/category-keywords] hit the page-walk safety cap; list may be partial");
    }
    setRules(rows);
    setLoading(false);
  }

  // RLS only permits service_role writes on category_keywords; the anon client
  // this page carries can read but never UPDATE/DELETE (writes silently match 0
  // rows). Route mutations through the server endpoint and only mutate local
  // state once the write actually lands.
  async function toggleActive(id: string, active: boolean) {
    const res = await adminFetch("/admin/api/rule-mutation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "category_keywords", action: "setActive", id, active }),
    });
    if (!res.ok) {
      setActionError("Failed to update the keyword rule. Please retry.");
      return;
    }
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, is_active: active } : r)));
  }

  // Gated by <ConfirmDialog> via pendingDelete — no native confirm().
  async function deleteRule(id: string) {
    const res = await adminFetch("/admin/api/rule-mutation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "category_keywords", action: "delete", id }),
    });
    if (!res.ok) {
      setActionError("Failed to delete the keyword rule. Please retry.");
      return;
    }
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  // Counters and the source <option> list are derived from ALL loaded rows, never
  // from the visible page. A counter that followed the page would read like a
  // complete number and hide the rest — exactly the 2026-08-10 clamp bug in a new
  // place — and a source filter built from the page could only offer sources you
  // had already scrolled to.
  const sources = [...new Set(rules.map((r) => r.source ?? "(any)"))].sort();

  const activeCount = rules.filter((r) => r.is_active).length;
  const inactiveCount = rules.length - activeCount;
  const pendingReviewCount = rules.filter((r) => !r.is_active && r.auto_generated).length;

  let filtered = rules;
  if (sourceFilter !== "all") {
    filtered = filtered.filter((r) => (r.source ?? "(any)") === sourceFilter);
  }
  if (statusFilter === "active") {
    filtered = filtered.filter((r) => r.is_active);
  } else if (statusFilter === "inactive") {
    filtered = filtered.filter((r) => !r.is_active);
  }

  // Paginate the FILTERED set: narrowing to 3 matches should give one page, not
  // page 9 of the unfiltered list.
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  // Clamp rather than trusting `page`: a filter change that shrinks the list can
  // leave the index past the end, which renders an empty page that reads as
  // "no results" while the rows are merely out of view.
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * pageSize;
  const visible = filtered.slice(pageStart, pageStart + pageSize);

  const grouped: Record<string, CategoryKeyword[]> = {};
  for (const r of visible) {
    const key = r.source ?? "(any)";
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
  }

  function changeStatusFilter(next: StatusFilter) {
    setStatusFilter(next);
    setPage(0);
  }

  function changeSourceFilter(next: string) {
    setSourceFilter(next);
    setPage(0);
  }

  // Rendered above AND below the list: with a full page of cards the bottom
  // control is the one in reach after scanning, and the top one avoids a scroll
  // back down just to advance.
  function Pager({ position }: { position: "top" | "bottom" }) {
    const atStart = currentPage === 0;
    const atEnd = currentPage >= pageCount - 1;
    const rangeEnd = Math.min(pageStart + pageSize, filtered.length);
    const btn =
      "text-xs px-2.5 py-1.5 rounded-lg border border-[var(--color-border)] bg-white cursor-pointer hover:bg-[var(--color-surface)] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white";

    return (
      <div
        className={`flex items-center justify-between gap-3 flex-wrap ${
          position === "top" ? "mb-4" : "mt-6"
        }`}
      >
        {/* Showing the absolute row range, not just the page number, is what tells
            an admin how much of the list is out of view. */}
        <span className="text-xs text-[var(--color-text-muted)]">
          Showing {filtered.length === 0 ? 0 : pageStart + 1}–{rangeEnd} of {filtered.length}
          {filtered.length !== rules.length && <> filtered</>} · Page {currentPage + 1} of{" "}
          {pageCount}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="First page"
            onClick={() => setPage(0)}
            disabled={atStart}
            className={btn}
          >
            « First
          </button>
          <button
            type="button"
            aria-label="Previous page"
            onClick={() => setPage(currentPage - 1)}
            disabled={atStart}
            className={btn}
          >
            ‹ Prev
          </button>
          <button
            type="button"
            aria-label="Next page"
            onClick={() => setPage(currentPage + 1)}
            disabled={atEnd}
            className={btn}
          >
            Next ›
          </button>
          <button
            type="button"
            aria-label="Last page"
            onClick={() => setPage(pageCount - 1)}
            disabled={atEnd}
            className={btn}
          >
            Last »
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">
          Category Keywords
        </h1>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs text-[var(--color-text-muted)]">
            {rules.length} total · {activeCount} active · {inactiveCount} inactive
          </span>
          {pendingReviewCount > 0 && (
            <span className="text-xs px-2 py-1 rounded bg-amber-50 text-amber-700 font-medium">
              {pendingReviewCount} pending review
            </span>
          )}
          <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
            Status:
            <select
              aria-label="Status filter"
              value={statusFilter}
              onChange={(e) => changeStatusFilter(e.target.value as StatusFilter)}
              className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white"
            >
              <option value="all">All</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only (pending review)</option>
            </select>
          </label>
          <select
            aria-label="Source filter"
            value={sourceFilter}
            onChange={(e) => changeSourceFilter(e.target.value)}
            className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white"
          >
            <option value="all">All sources</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
            Per page:
            <select
              aria-label="Rules per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(0);
              }}
              className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white"
            >
              {PAGE_SIZE_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : Object.keys(grouped).length === 0 ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">No category keywords yet</p>
      ) : (
        <div>
          <Pager position="top" />
          <div className="space-y-8">
            {Object.entries(grouped).map(([source, sourceRules]) => (
              <div key={source}>
                <h2 className="font-[family-name:var(--font-display)] font-bold text-lg mb-3 text-[var(--color-text-secondary)]">
                  {source}{" "}
                  <span className="text-sm font-normal text-[var(--color-text-muted)]">
                    ({sourceRules.length})
                  </span>
                </h2>
                <div className="space-y-2">
                  {sourceRules.map((rule) => {
                    const isPending = !rule.is_active && rule.auto_generated;
                    return (
                      <div
                        key={rule.id}
                        data-rule-keyword={rule.keyword}
                        className={`bg-white rounded-xl border p-4 ${
                          isPending
                            ? "border-amber-300 ring-1 ring-amber-200"
                            : !rule.is_active
                              ? "border-[var(--color-border)] opacity-50"
                              : "border-[var(--color-border)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className="font-medium text-sm">{rule.keyword}</span>
                              <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                                → {rule.category}
                              </span>
                              <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
                                P{rule.priority}
                              </span>
                              <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
                                {rule.match_scope}
                              </span>
                              {rule.auto_generated && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">
                                  auto
                                </span>
                              )}
                              {isPending && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                                  needs review
                                </span>
                              )}
                            </div>
                            {/* `created_at` tells an admin whether "never used"
                              means dead or just learned this morning — the two
                              need opposite actions, and with 1,500 rows there is
                              no other way to tell them apart. */}
                            <p className="text-xs text-[var(--color-text-muted)]">
                              {rule.source_event_count} event
                              {rule.source_event_count === 1 ? "" : "s"} backed · added{" "}
                              {new Date(rule.created_at).toLocaleDateString()} ·{" "}
                              {rule.last_used_at ? (
                                <>last used {new Date(rule.last_used_at).toLocaleDateString()}</>
                              ) : (
                                <span className="text-amber-700">never used</span>
                              )}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isPending && (
                              <button
                                onClick={() => toggleActive(rule.id, true)}
                                className="text-xs px-2 py-1 rounded cursor-pointer bg-green-600 text-white hover:bg-green-700 font-medium"
                              >
                                Approve
                              </button>
                            )}
                            <button
                              onClick={() => toggleActive(rule.id, !rule.is_active)}
                              className={`text-xs px-2 py-1 rounded cursor-pointer ${rule.is_active ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"}`}
                            >
                              {rule.is_active ? "Active" : "Disabled"}
                            </button>
                            <button
                              onClick={() => setPendingDelete({ id: rule.id, label: rule.keyword })}
                              className="text-xs px-2 py-1 rounded bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <Pager position="bottom" />
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[110] px-4 py-2 rounded-lg bg-red-600 text-white text-sm shadow-lg flex items-center gap-3"
        >
          {actionError}
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this keyword rule?"
        body={pendingDelete?.label}
        confirmLabel="Delete"
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) void deleteRule(target.id);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
