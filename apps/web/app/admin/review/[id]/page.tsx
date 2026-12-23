"use client";

export const runtime = "edge";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin-fetch";
import type { ConfirmRequest } from "@/lib/admin/contracts";
import type { ApiError } from "@/lib/api-answers";
import { normalizeExtractLogic } from "@/lib/extract-logic";
import { runRuleInSandbox } from "@/lib/rule-sandbox";
import { readErrorMessage, type SingleRowRead } from "@/lib/read-error";

export default function EventReviewDetail() {
  const { id } = useParams() as { id: string };
  const router = useRouter();
  const [event, setEvent] = useState<Record<string, unknown> | null>(null);
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("");
  const [saveRule, setSaveRule] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [ruleRegex, setRuleRegex] = useState("");
  const [ruleFunc, setRuleFunc] = useState("");
  const [testOutput, setTestOutput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A failed read is not a slow one: without this the page said "Loading..."
  // forever (#256).
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getSupabase()
      .from("events")
      .select("*")
      .eq("id", id)
      .single()
      .then(({ data, error, status }: SingleRowRead) => {
        if (error) {
          setLoadError(readErrorMessage(error, status));
          return;
        }
        if (!data) return;
        setEvent(data);
        // Pre-fill from DeepSeek attempt
        const ds = data.deepseek_response as Record<string, unknown> | null;
        if (ds?.extracted) {
          const ext = ds.extracted as Record<string, string | null>;
          setStartDate(ext.start_date ?? "");
          setStartTime(ext.start_time ?? "");
          setEndDate(ext.end_date ?? "");
          setEndTime(ext.end_time ?? "");
        }
        if (ds?.rule) {
          const rule = ds.rule as Record<string, unknown>;
          setRuleName(String(rule.pattern_name ?? ""));
          setRuleRegex(String(rule.regex_pattern ?? ""));
          setRuleFunc(String(rule.extract_function ?? ""));
          setSaveRule(ds.is_reusable === true);
        }
      });
  }, [id]);

  async function handleTestRule() {
    if (!event?.raw_date_text || !ruleFunc) return;
    const run = await runRuleInSandbox(
      normalizeExtractLogic(ruleFunc),
      String(event.raw_date_text),
    );
    setTestOutput(
      JSON.stringify(
        run.ok ? { success: true, result: run.value } : { success: false, error: run.error },
        null,
        2,
      ),
    );
  }

  async function handleSave(withRule: boolean) {
    if (!event) return;
    setSaving(true);

    const startISO =
      startDate && startTime
        ? `${startDate}T${startTime}:00+08:00`
        : startDate
          ? `${startDate}T00:00:00+08:00`
          : null;
    const endISO =
      endDate && endTime
        ? `${endDate}T${endTime}:00+08:00`
        : endDate
          ? `${endDate}T00:00:00+08:00`
          : null;

    // A refused or failed save stays on the page and says why (#286).
    let failure: string | null = null;
    try {
      const res = await adminFetch("/admin/api/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: event.id as string,
          startTime: startISO,
          endTime: endISO,
          saveRule: withRule,
          rule: withRule
            ? {
                source: event.source as string,
                pattern_name: ruleName,
                regex_pattern: ruleRegex,
                extract_function: normalizeExtractLogic(ruleFunc),
                example_input: event.raw_date_text as string | null,
              }
            : null,
        } satisfies ConfirmRequest),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
        failure = body?.error || `HTTP ${res.status}`;
      }
    } catch (e) {
      failure = (e instanceof Error && e.message) || String(e);
    }

    setSaving(false);
    setSaveError(failure);
    if (failure === null) router.push("/admin/review");
  }

  if (!event)
    return loadError !== null ? (
      <p
        role="alert"
        className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
      >
        Couldn&apos;t load this event: {loadError}
      </p>
    ) : (
      <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
    );

  const ds = event.deepseek_response as Record<string, unknown> | null;

  return (
    <div className="max-w-3xl">
      <button
        onClick={() => router.back()}
        className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] mb-4 cursor-pointer"
      >
        &larr; Back
      </button>

      <div className="bg-white rounded-xl border border-[var(--color-border)] p-6 space-y-6">
        {/* Header */}
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
              {String(event.review_status)}
            </span>
            <span className="text-xs text-[var(--color-text-muted)]">{String(event.source)}</span>
          </div>
          <h1 className="font-[family-name:var(--font-display)] font-bold text-xl">
            {String(event.title)}
          </h1>
          {event.source_url ? (
            <a
              href={String(event.source_url)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-[var(--color-orange)] hover:underline"
            >
              Open source page
            </a>
          ) : null}
        </div>

        {/* Raw text */}
        <div>
          <label className="block text-xs font-medium text-[var(--color-text-muted)] mb-1">
            Raw Date Text
          </label>
          <div className="bg-[var(--color-surface)] rounded-lg p-3 text-sm font-mono">
            {String(event.raw_date_text ?? "N/A")}
          </div>
        </div>

        {/* DeepSeek attempt */}
        {ds && (
          <div className="bg-[var(--color-surface)] rounded-lg p-4">
            <p className="text-xs font-medium text-[var(--color-text-muted)] mb-2">
              DeepSeek Attempt (confidence: {String(ds.confidence ?? "?")})
            </p>
            <div className="text-xs font-mono space-y-1">
              <p>Extracted: {JSON.stringify(ds.extracted)}</p>
              <p>Reusable: {String(ds.is_reusable)}</p>
            </div>
          </div>
        )}

        {/* Correction inputs */}
        <div>
          <h3 className="text-sm font-medium mb-3">Your Correction</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                Start Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                Start Time (SGT)
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">End Date</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                End Time (SGT)
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
              />
            </div>
          </div>
        </div>

        {/* Rule section */}
        <div className="border-t border-[var(--color-border)] pt-4">
          <label className="flex items-center gap-2 text-sm mb-3 cursor-pointer">
            <input
              type="checkbox"
              checked={saveRule}
              onChange={(e) => setSaveRule(e.target.checked)}
              className="accent-[var(--color-orange)]"
            />
            Save rule to rule list
          </label>

          {saveRule && (
            <div className="space-y-3 pl-6">
              <div>
                <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                  Rule Name
                </label>
                <input
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                  Regex Pattern
                </label>
                <input
                  value={ruleRegex}
                  onChange={(e) => setRuleRegex(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                  JS Extract Function
                </label>
                <textarea
                  value={ruleFunc}
                  onChange={(e) => setRuleFunc(e.target.value)}
                  rows={6}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
                />
              </div>
              <button
                onClick={handleTestRule}
                className="px-4 py-1.5 rounded-lg bg-[var(--color-surface)] text-sm font-medium border border-[var(--color-border)] hover:bg-gray-100 cursor-pointer"
              >
                Test Rule
              </button>
              {testOutput && (
                <pre className="bg-[var(--color-surface)] rounded-lg p-3 text-xs font-mono overflow-auto max-h-40">
                  {testOutput}
                </pre>
              )}
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex gap-3 pt-2">
          <button
            onClick={() => handleSave(false)}
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-white border border-[var(--color-border)] text-sm font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
          >
            Save Event Only
          </button>
          {saveRule && (
            <button
              onClick={() => handleSave(true)}
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[var(--color-orange)] text-white text-sm font-medium hover:bg-[var(--color-orange-light)] disabled:opacity-50 cursor-pointer"
            >
              Save Event + Rule
            </button>
          )}
        </div>
        {saveError !== null && (
          <p
            role="alert"
            className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
          >
            Save failed: {saveError}
          </p>
        )}
      </div>
    </div>
  );
}
