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

export default function AdminCategoryKeywordsPage() {
  const [rules, setRules] = useState<CategoryKeyword[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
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

  const grouped: Record<string, CategoryKeyword[]> = {};
  for (const r of filtered) {
    const key = r.source ?? "(any)";
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(r);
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
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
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
            onChange={(e) => setSourceFilter(e.target.value)}
            className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white"
          >
            <option value="all">All sources</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : Object.keys(grouped).length === 0 ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">No category keywords yet</p>
      ) : (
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
