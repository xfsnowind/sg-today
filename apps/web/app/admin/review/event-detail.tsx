"use client";

import { useEffect, useRef, useState } from "react";
import { formatSgtIso } from "@sg-today/types";
import { getSupabase } from "@/lib/supabase";
import { adminFetch } from "@/lib/admin/admin-fetch";
import { timeFields } from "@/lib/admin/confirmed-sessions";
import type { ConfirmAsk, ConfirmRequest } from "@/lib/admin/contracts";
import type { ReviewEvent } from "@/lib/admin/review-queue";
import { normalizeExtractLogic } from "@/lib/admin/extract-logic";
import { runRuleInSandbox } from "@/lib/admin/rule-sandbox";
import { readErrorMessage } from "@/lib/read-error";
import { ConfirmDialog } from "../confirm-dialog";
import { ReadErrorAlert } from "../read-error-alert";

/**
 * The first values of the form: the stored time, and the rule that DeepSeek wrote. The
 * time that DeepSeek read can be months old, so it is only taken on a click.
 */
function draftOf(event: ReviewEvent) {
  const attempt = event.deepseek_response;
  const rule = attempt?.rule;
  return {
    ...timeFields(event),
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
  const [draft, setDraft] = useState(() => draftOf(event));
  const [testOutput, setTestOutput] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** The question of a save that costs sessions, and how to go on with it. */
  const [ask, setAsk] = useState<(ConfirmAsk & { goOn: () => void }) | null>(null);
  const pressedSave = useRef<HTMLButtonElement>(null);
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

  async function handleSave(withRule: boolean, removeSessions?: number) {
    setSaving(true);
    setAsk(null);

    // A refused or failed save keeps the editor open and says why (#286).
    let failure: string | null = null;
    let sessionsToRemove: number | undefined;
    try {
      const res = await adminFetch("/admin/api/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...confirmRequest(event, draft, withRule), removeSessions }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as Partial<ConfirmAsk> | null;
        failure = body?.error || `HTTP ${res.status}`;
        sessionsToRemove = body?.sessionsToRemove;
        if (sessionsToRemove) {
          const goOn = () => handleSave(withRule, sessionsToRemove);
          setAsk({ ...(body as ConfirmAsk), goOn });
        }
      }
    } catch (e) {
      failure = (e instanceof Error && e.message) || String(e);
    }

    setSaving(false);
    // A question is shown as one. The list still hears it, for an editor closed meanwhile.
    setSaveError(sessionsToRemove ? null : failure);
    onDone(failure);
  }

  const ds = event.deepseek_response;
  const read = ds?.extracted;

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
          {read?.start_date && (
            <button
              onClick={() =>
                edit({
                  startDate: read.start_date ?? "",
                  startTime: read.start_time ?? "",
                  endDate: read.end_date ?? "",
                  endTime: read.end_time ?? "",
                })
              }
              className="mt-3 px-4 py-1.5 rounded-lg bg-white text-sm font-medium border border-[var(--color-border)] hover:bg-gray-50 cursor-pointer"
            >
              Use these times
            </button>
          )}
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium mb-3">Your Correction</h3>
        {event.is_recurring && (
          <p className="text-xs text-[var(--color-text-muted)] mb-3">
            The site lists this event by its sessions. Another start or end time moves them too. You
            are asked before any session is removed.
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
          onClick={(e) => {
            pressedSave.current = e.currentTarget;
            handleSave(false);
          }}
          disabled={saving}
          className="px-4 py-2 rounded-lg bg-white border border-[var(--color-border)] text-sm font-medium hover:bg-gray-50 disabled:opacity-50 cursor-pointer"
        >
          Save Event Only
        </button>
        {draft.saveRule && (
          <button
            onClick={(e) => {
              pressedSave.current = e.currentTarget;
              handleSave(true);
            }}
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
      <ConfirmDialog
        open={ask !== null}
        title={`Remove ${ask?.sessionsToRemove} of ${ask?.sessions} session${ask?.sessions === 1 ? "" : "s"}?`}
        body="They do not fit the days you entered. This cannot be undone."
        confirmLabel="Remove and save"
        cancelLabel="Keep editing"
        onConfirm={() => ask?.goOn()}
        onCancel={() => setAsk(null)}
        returnFocusTo={pressedSave}
      />
    </div>
  );
}
