"use client";

import { useEffect, useState } from "react";
import { formatSgtIso } from "@sg-today/types";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin/admin-fetch";
import type { ConfirmRequest } from "@/lib/admin/contracts";
import type { ReviewEvent } from "@/lib/admin/review-queue";
import type { ApiError } from "@/lib/api-answers";
import { normalizeExtractLogic } from "@/lib/admin/extract-logic";
import { runRuleInSandbox } from "@/lib/admin/rule-sandbox";
import { readErrorMessage } from "@/lib/read-error";
import { ReadErrorAlert } from "../read-error-alert";

/** What DeepSeek read, as the first values of the form. An empty string is an empty field. */
function draftOf(attempt: ReviewEvent["deepseek_response"]) {
  const { extracted, rule } = attempt ?? {};
  return {
    startDate: extracted?.start_date ?? "",
    startTime: extracted?.start_time ?? "",
    endDate: extracted?.end_date ?? "",
    endTime: extracted?.end_time ?? "",
    saveRule: Boolean(rule) && attempt?.is_reusable === true,
    ruleName: String(rule?.pattern_name ?? ""),
    ruleRegex: String(rule?.regex_pattern ?? ""),
    ruleBody: String(rule?.extract_function ?? ""),
  };
}
type Draft = ReturnType<typeof draftOf>;

function confirmRequest(event: ReviewEvent, draft: Draft, withRule: boolean): ConfirmRequest {
  const instant = (date: string, time: string) => (date ? formatSgtIso(date, time || null) : null);
  return {
    eventId: event.id,
    startTime: instant(draft.startDate, draft.startTime),
    endTime: instant(draft.endDate, draft.endTime),
    saveRule: withRule,
    rule: withRule
      ? {
          source: event.source,
          pattern_name: draft.ruleName,
          regex_pattern: draft.ruleRegex,
          extract_function: normalizeExtractLogic(draft.ruleBody),
          example_input: event.raw_date_text,
        }
      : null,
  };
}

/** Hears how a save ended, also when its editor was closed before: null, or why it failed. */
type OnDone = (failure: string | null) => void;

/** The editor of an opened row. It reads the event again, whole. */
export function EventDetail({ eventId, onDone }: { eventId: string; onDone: OnDone }) {
  const [event, setEvent] = useState<ReviewEvent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getSupabase()
      .from("events")
      .select("*")
      .eq("id", eventId)
      .single()
      .then(({ data, error, status }) => {
        if (error) setLoadError(readErrorMessage(error, status));
        else if (data) setEvent(data as ReviewEvent);
      });
  }, [eventId]);

  if (event) return <ReviewEditor event={event} onDone={onDone} />;
  return loadError !== null ? (
    <ReadErrorAlert
      what="this event"
      message={loadError}
      className="text-sm text-red-700 bg-red-50 px-4 py-3"
    />
  ) : (
    <p className="text-[var(--color-text-muted)] py-6 text-center text-sm">Loading...</p>
  );
}

function ReviewEditor({ event, onDone }: { event: ReviewEvent; onDone: OnDone }) {
  const [draft, setDraft] = useState(() => draftOf(event.deepseek_response));
  const [testOutput, setTestOutput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const edit = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));

  async function handleTestRule() {
    if (!event.raw_date_text || !draft.ruleBody) return;
    const run = await runRuleInSandbox(normalizeExtractLogic(draft.ruleBody), event.raw_date_text);
    setTestOutput(
      JSON.stringify(
        run.ok ? { success: true, result: run.value } : { success: false, error: run.error },
        null,
        2,
      ),
    );
  }

  async function handleSave(withRule: boolean) {
    setSaving(true);

    // A refused or failed save keeps the editor open and says why (#286).
    let failure: string | null = null;
    try {
      const res = await adminFetch("/admin/api/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmRequest(event, draft, withRule)),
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
    onDone(failure);
  }

  const ds = event.deepseek_response;

  return (
    <div
      className="border-t border-[var(--color-border)] p-4 space-y-5"
      onClick={(e) => e.stopPropagation()}
    >
      {event.source_url ? (
        <a
          href={event.source_url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-[var(--color-orange)] hover:underline"
        >
          Open source page ↗
        </a>
      ) : null}

      <div>
        <label className="block text-xs font-medium text-[var(--color-text-muted)] mb-1">
          Raw Date Text
        </label>
        <div className="bg-[var(--color-surface)] rounded-lg p-3 text-sm font-mono">
          {event.raw_date_text ?? "N/A"}
        </div>
      </div>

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

      <div>
        <h3 className="text-sm font-medium mb-3">Your Correction</h3>
        {event.is_recurring && (
          <p className="text-xs text-[var(--color-text-muted)] mb-3">
            The site lists this event by its sessions. A saved time removes the sessions outside its
            days, and all of them when none starts at the saved start.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">Start Date</label>
            <input
              type="date"
              value={draft.startDate}
              onChange={(e) => edit({ startDate: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">
              Start Time (SGT)
            </label>
            <input
              type="time"
              value={draft.startTime}
              onChange={(e) => edit({ startTime: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">End Date</label>
            <input
              type="date"
              value={draft.endDate}
              onChange={(e) => edit({ endDate: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--color-text-muted)] mb-1">
              End Time (SGT)
            </label>
            <input
              type="time"
              value={draft.endTime}
              onChange={(e) => edit({ endTime: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm"
            />
          </div>
        </div>
      </div>

      <div className="border-t border-[var(--color-border)] pt-4">
        <label className="flex items-center gap-2 text-sm mb-3 cursor-pointer">
          <input
            type="checkbox"
            checked={draft.saveRule}
            onChange={(e) => edit({ saveRule: e.target.checked })}
            className="accent-[var(--color-orange)]"
          />
          Save rule to rule list
        </label>

        {draft.saveRule && (
          <div className="space-y-3 pl-6">
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">Rule Name</label>
              <input
                value={draft.ruleName}
                onChange={(e) => edit({ ruleName: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                Regex Pattern
              </label>
              <input
                value={draft.ruleRegex}
                onChange={(e) => edit({ ruleRegex: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--color-border)] text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-[var(--color-text-muted)] mb-1">
                JS Extract Function
              </label>
              <textarea
                value={draft.ruleBody}
                onChange={(e) => edit({ ruleBody: e.target.value })}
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

      <div className="flex gap-3">
        <button
          onClick={() => handleSave(false)}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-white border border-[var(--color-border)] text-sm font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          Save Event Only
        </button>
        {draft.saveRule && (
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
  );
}
