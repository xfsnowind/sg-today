"use client";

import { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
);

interface Rule {
  id: string;
  source: string;
  pattern_name: string;
  regex_pattern: string;
  extract_logic: string;
  example_input: string | null;
  priority: number;
  is_active: boolean;
  auto_generated: boolean;
  created_at: string;
}

export default function AdminRulesPage() {
  const [rules, setRules] = useState<Rule[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceFilter, setSourceFilter] = useState("all");

  useEffect(() => {
    loadRules();
  }, []);

  async function loadRules() {
    setLoading(true);
    const { data } = await supabase
      .from("date_format_rules")
      .select("*")
      .order("source")
      .order("priority", { ascending: false });
    setRules((data ?? []) as Rule[]);
    setLoading(false);
  }

  async function toggleActive(id: string, active: boolean) {
    await supabase.from("date_format_rules").update({ is_active: active }).eq("id", id);
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, is_active: active } : r)));
  }

  async function deleteRule(id: string) {
    if (!confirm("Delete this rule?")) return;
    await supabase.from("date_format_rules").delete().eq("id", id);
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  const sources = [...new Set(rules.map((r) => r.source))].sort();
  const filtered = sourceFilter === "all" ? rules : rules.filter((r) => r.source === sourceFilter);

  // Group by source
  const grouped: Record<string, Rule[]> = {};
  for (const r of filtered) {
    if (!grouped[r.source]) grouped[r.source] = [];
    grouped[r.source].push(r);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">
          Extraction Rules
        </h1>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--color-text-muted)]">{rules.length} rules</span>
          <select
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
        <p className="text-[var(--color-text-muted)] py-12 text-center">No rules yet</p>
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
                {sourceRules.map((rule) => (
                  <div
                    key={rule.id}
                    className={`bg-white rounded-xl border border-[var(--color-border)] p-4 ${!rule.is_active ? "opacity-50" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-medium text-sm">{rule.pattern_name}</span>
                          <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
                            P{rule.priority}
                          </span>
                          {rule.auto_generated && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">
                              auto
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
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => toggleActive(rule.id, !rule.is_active)}
                          className={`text-xs px-2 py-1 rounded cursor-pointer ${rule.is_active ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"}`}
                        >
                          {rule.is_active ? "Active" : "Disabled"}
                        </button>
                        <button
                          onClick={() => deleteRule(rule.id)}
                          className="text-xs px-2 py-1 rounded bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
