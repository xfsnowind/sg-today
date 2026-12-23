"use client";

export const runtime = "edge";

import { fetchAllPages, MAX_ROWS_PER_READ } from "@sg-today/supabase-client";
import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin-fetch";
import { readErrorMessage } from "@/lib/read-error";
import { ConfirmDialog } from "../confirm-dialog";
import { RuleResultPreview } from "../rule-result-preview";

interface PricePattern {
  id: string;
  source: string;
  pattern_name: string;
  regex_pattern: string;
  extract_logic: string;
  example_input: string | null;
  example_output: Record<string, unknown> | null;
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  match_count: number;
  last_matched_at: string | null;
  created_at: string;
}

type StatusFilter = "all" | "active" | "inactive";

export default function AdminPricePatternsPage() {
  const [rules, setRules] = useState<PricePattern[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // Pending destructive action, rendered by <ConfirmDialog>. Holds the row so
  // the dialog can name WHICH one is about to be deleted.
  const [pendingDelete, setPendingDelete] = useState<{ id: string; label: string } | null>(null);
  // Inline failure notice — replaces alert(), which blocked the thread and
  // rendered as browser chrome.
  const [actionError, setActionError] = useState<string | null>(null);
  // A failed read is not an empty table, and a walk that failed part-way is not
  // the whole list (#256).
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    loadRules();
  }, []);

  async function loadRules() {
    setLoading(true);
    try {
      // Paged for the same reason as /admin/category-keywords: PostgREST clamps
      // every response at db-max-rows (1000), and a full-but-clamped page looks
      // identical to a short final page. Empty today, so the walk exits in one
      // round-trip — it's here so growth past the cap can't silently hide patterns.
      const { rows, truncated } = await fetchAllPages(
        async (offset, pageSize) => {
          const { data, count, error, status } = await getSupabase()
            .from("price_patterns")
            .select("*", { count: "exact" })
            .order("source")
            .order("priority", { ascending: false })
            // Ties have no stable order between pages (#466).
            .order("id")
            .range(offset, offset + pageSize - 1);
          // A failed page resolves with data null, which would end the walk as an
          // empty last page.
          if (error) throw new Error(readErrorMessage(error, status));
          return { rows: (data ?? []) as PricePattern[], total: count };
        },
        MAX_ROWS_PER_READ,
        20,
      );
      if (truncated) {
        console.warn("[admin/price-patterns] hit the page-walk safety cap; list may be partial");
      }
      setRules(rows);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  // RLS only permits service_role writes on price_patterns; the anon client
  // this page carries can read but never UPDATE/DELETE (writes silently match 0
  // rows). Route mutations through the server endpoint and only mutate local
  // state once the write actually lands.
  async function toggleActive(id: string, active: boolean) {
    const res = await adminFetch("/admin/api/rule-mutation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "price_patterns", action: "setActive", id, active }),
    });
    if (!res.ok) {
      setActionError("Failed to update the price pattern. Please retry.");
      return;
    }
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, is_active: active } : r)));
  }

  // Gated by <ConfirmDialog> via pendingDelete — no native confirm().
  async function deleteRule(id: string) {
    const res = await adminFetch("/admin/api/rule-mutation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ table: "price_patterns", action: "delete", id }),
    });
    if (!res.ok) {
      setActionError("Failed to delete the price pattern. Please retry.");
      return;
    }
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  const sources = [...new Set(rules.map((r) => r.source))].sort();
  const activeCount = rules.filter((r) => r.is_active).length;
  const inactiveCount = rules.length - activeCount;
  const pendingReviewCount = rules.filter((r) => !r.is_active && r.auto_generated).length;

  let filtered = rules;
  if (sourceFilter !== "all") {
    filtered = filtered.filter((r) => r.source === sourceFilter);
  }
  if (statusFilter === "active") {
    filtered = filtered.filter((r) => r.is_active);
  } else if (statusFilter === "inactive") {
    filtered = filtered.filter((r) => !r.is_active);
  }

  const grouped: Record<string, PricePattern[]> = {};
  for (const r of filtered) {
    if (!grouped[r.source]) grouped[r.source] = [];
    grouped[r.source].push(r);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">
          Price Patterns
        </h1>
        <div className="flex items-center gap-2 flex-wrap">
          {loadError === null && (
            <span className="text-xs text-[var(--color-text-muted)]">
              {rules.length} total · {activeCount} active · {inactiveCount} inactive
            </span>
          )}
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

      {loadError !== null && (
        <p
          role="alert"
          className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3"
        >
          Couldn&apos;t load price patterns: {loadError}
        </p>
      )}
      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : Object.keys(grouped).length === 0 ? (
        loadError === null && (
          <p className="text-[var(--color-text-muted)] py-12 text-center">No price patterns yet</p>
        )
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
                            <span className="font-medium text-sm">{rule.pattern_name}</span>
                            <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
                              P{rule.priority}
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
                          <p className="text-xs font-mono text-[var(--color-text-muted)] truncate">
                            {rule.regex_pattern}
                          </p>
                          {rule.example_input && (
                            <p className="text-xs text-[var(--color-text-muted)] mt-1">
                              Example: {rule.example_input.slice(0, 80)}
                            </p>
                          )}
                          <RuleResultPreview
                            table="price_patterns"
                            regexPattern={rule.regex_pattern}
                            extractLogic={rule.extract_logic}
                            exampleInput={rule.example_input}
                          />
                          <p className="text-xs text-[var(--color-text-muted)] mt-1">
                            {rule.match_count} hits
                            {rule.last_matched_at && (
                              <span>
                                {" "}
                                · last fired {new Date(rule.last_matched_at).toLocaleDateString()}
                              </span>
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
                            onClick={() =>
                              setPendingDelete({ id: rule.id, label: rule.pattern_name })
                            }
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
        title="Delete this price pattern?"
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
