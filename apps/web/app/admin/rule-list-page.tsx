"use client";

import { fetchAllPages, MAX_ROWS_PER_READ } from "@sg-today/supabase-client";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import type { RuleMutationRequest, RuleTable } from "@/lib/admin/contracts";
import { mutateRule } from "@/lib/admin-fetch";
import { readErrorMessage } from "@/lib/read-error";
import { getSupabase } from "@/lib/supabase";
import { ConfirmDialog } from "./confirm-dialog";
import { DEFAULT_PAGE_SIZE, type Pager, type PageSizeSelect } from "./pager";
import { ReadErrorAlert } from "./read-error-alert";

/** The columns the list itself reads. A page's own columns are for its render functions. */
export interface LearnedRule {
  id: string;
  is_active: boolean;
  auto_generated: boolean;
}

interface RuleListPageProps<T extends LearnedRule> {
  table: RuleTable;
  /** The page's path under /admin, for the console. */
  route: string;
  title: string;
  /** As in "Delete this rule?" and "No rules yet". */
  noun: { one: string; many: string };
  /** The heading a rule is listed under, which is also its entry in the source filter. */
  sourceOf: (rule: T) => string;
  /** What the card and the delete dialog call the rule. */
  nameOf: (rule: T) => string;
  rowAttr?: (rule: T) => Record<`data-${string}`, string>;
  /** The tags between the rule's name and its "auto" tag. */
  renderTags: (rule: T) => ReactNode;
  /** The card below the name and the tags. */
  renderBody: (rule: T) => ReactNode;
  /** The controls of a list shown a page at a time. Without them every rule is on screen. */
  pager?: {
    /** Drawn above and below the list. */
    renderNav: (props: ComponentProps<typeof Pager>) => ReactNode;
    /** Drawn in the header. */
    renderPageSize: (
      props: Pick<ComponentProps<typeof PageSizeSelect>, "pageSize" | "onChange">,
    ) => ReactNode;
  };
}

type StatusFilter = "all" | "active" | "inactive";

/**
 * Reads every rule of `table`. PostgREST clamps an answer at db-max-rows, and a
 * clamped answer looks like a short last one: a single select once showed 1,000
 * of 1,491 keywords, and "1000 total" above them.
 */
async function readRules<T>(table: RuleTable, route: string): Promise<T[]> {
  const { rows, truncated } = await fetchAllPages(
    async (offset, pageSize) => {
      const { data, count, error, status } = await getSupabase()
        .from(table)
        .select("*", { count: "exact" })
        .order("source")
        .order("priority", { ascending: false })
        // Ties have no stable order between pages (#466).
        .order("id")
        .range(offset, offset + pageSize - 1);
      // A failed page resolves with data null, which would end the walk as an
      // empty last page.
      if (error) throw new Error(readErrorMessage(error, status));
      return { rows: (data ?? []) as T[], total: count };
    },
    MAX_ROWS_PER_READ,
    20,
  );
  if (truncated) {
    console.warn(`[admin/${route}] hit the page-walk safety cap; list may be partial`);
  }
  return rows;
}

/** The rules of one table, read once, and the two changes an admin can make to one. */
function useRules<T extends LearnedRule>(table: RuleTable, route: string, noun: string) {
  const [rules, setRules] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed read is not an empty table, and a walk that failed part-way is not
  // the whole list (#256).
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    loadRules();
  }, []);

  async function loadRules() {
    setLoading(true);
    try {
      setRules(await readRules<T>(table, route));
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  // Only service_role may write these tables. A write by this page's own client
  // matches 0 rows and reports no error, so changes go through the server, and
  // the list changes once the write has landed.
  async function change(request: RuleMutationRequest, verb: string, apply: (rules: T[]) => T[]) {
    // Without a connection `fetch` throws (#609).
    const res = await mutateRule(request).catch(() => null);
    if (res?.ok) setRules(apply);
    else setActionError(`Failed to ${verb} the ${noun}. Please retry.`);
  }

  const setActive = (id: string, active: boolean) =>
    change({ table, action: "setActive", id, active }, "update", (prev) =>
      prev.map((r) => (r.id === id ? { ...r, is_active: active } : r)),
    );

  const remove = (id: string) =>
    change({ table, action: "delete", id }, "delete", (prev) => prev.filter((r) => r.id !== id));

  return {
    rules,
    loading,
    loadError,
    actionError,
    dismissActionError: () => setActionError(null),
    setActive,
    remove,
  };
}

/** A learned-rule table: load, filter, switch on and off, delete. */
export function RuleListPage<T extends LearnedRule>({
  table,
  route,
  title,
  noun,
  sourceOf,
  nameOf,
  rowAttr,
  renderTags,
  renderBody,
  pager,
}: RuleListPageProps<T>) {
  const { rules, loading, loadError, actionError, dismissActionError, setActive, remove } =
    useRules<T>(table, route, noun.one);
  const [sourceFilter, setSourceFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [pendingDelete, setPendingDelete] = useState<T | null>(null);

  let filtered = rules;
  if (sourceFilter !== "all") filtered = filtered.filter((r) => sourceOf(r) === sourceFilter);
  if (statusFilter === "active") filtered = filtered.filter((r) => r.is_active);
  if (statusFilter === "inactive") filtered = filtered.filter((r) => !r.is_active);

  // Only the cards on screen are paged. The counters and the source filter read
  // every loaded rule: a counter of one page would pass for the whole number.
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  // A list that got shorter can leave `page` past its end, and an empty page
  // reads as "no results".
  const currentPage = Math.min(page, pageCount - 1);
  const pageStart = currentPage * pageSize;
  const visible = pager ? filtered.slice(pageStart, pageStart + pageSize) : filtered;

  const groups = (
    <RuleGroups
      rules={visible}
      sourceOf={sourceOf}
      renderCard={(rule) => (
        <RuleCard
          key={rule.id}
          rule={rule}
          name={nameOf(rule)}
          attributes={rowAttr?.(rule)}
          tags={renderTags(rule)}
          onSetActive={(active) => setActive(rule.id, active)}
          onDelete={() => setPendingDelete(rule)}
        >
          {renderBody(rule)}
        </RuleCard>
      )}
    />
  );

  const nav = (className: string) =>
    pager?.renderNav({
      page: currentPage,
      pageCount,
      totalRows: filtered.length,
      pageSize,
      unfilteredTotal: rules.length,
      onPageChange: setPage,
      className,
    });

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">{title}</h1>
        <div className="flex items-center gap-2 flex-wrap">
          {loadError === null && <RuleCounts rules={rules} />}
          <RuleFilters
            status={statusFilter}
            onStatusChange={(next) => {
              setStatusFilter(next);
              setPage(0);
            }}
            source={sourceFilter}
            sources={[...new Set(rules.map(sourceOf))].sort()}
            onSourceChange={(next) => {
              setSourceFilter(next);
              setPage(0);
            }}
          />
          {pager?.renderPageSize({
            pageSize,
            onChange: (next) => {
              setPageSize(next);
              setPage(0);
            },
          })}
        </div>
      </div>

      {loadError !== null && <ReadErrorAlert what={noun.many} message={loadError} />}
      {loading ? (
        <p className="text-[var(--color-text-muted)] py-12 text-center">Loading...</p>
      ) : visible.length === 0 ? (
        loadError === null && (
          <p className="text-[var(--color-text-muted)] py-12 text-center">
            {rules.length === 0 ? `No ${noun.many} yet` : `No ${noun.many} match the filters`}
          </p>
        )
      ) : pager ? (
        <div>
          {nav("mb-4")}
          {groups}
          {nav("mt-6")}
        </div>
      ) : (
        groups
      )}

      {actionError && <ActionErrorNotice message={actionError} onDismiss={dismissActionError} />}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`Delete this ${noun.one}?`}
        body={pendingDelete ? nameOf(pendingDelete) : undefined}
        confirmLabel="Delete"
        onConfirm={() => {
          setPendingDelete(null);
          if (pendingDelete) void remove(pendingDelete.id);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

/** How many rules there are, and how many wait for review. */
function RuleCounts({ rules }: { rules: LearnedRule[] }) {
  const activeCount = rules.filter((r) => r.is_active).length;
  const pendingReviewCount = rules.filter((r) => !r.is_active && r.auto_generated).length;
  return (
    <>
      <span className="text-xs text-[var(--color-text-muted)]">
        {rules.length} total · {activeCount} active · {rules.length - activeCount} inactive
      </span>
      {pendingReviewCount > 0 && (
        <span className="text-xs px-2 py-1 rounded bg-amber-50 text-amber-700 font-medium">
          {pendingReviewCount} pending review
        </span>
      )}
    </>
  );
}

const SELECT = "text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border)] bg-white";

function RuleFilters({
  status,
  onStatusChange,
  source,
  sources,
  onSourceChange,
}: {
  status: StatusFilter;
  onStatusChange: (next: StatusFilter) => void;
  source: string;
  sources: string[];
  onSourceChange: (next: string) => void;
}) {
  return (
    <>
      <label className="text-xs text-[var(--color-text-muted)] flex items-center gap-1">
        Status:
        <select
          aria-label="Status filter"
          value={status}
          onChange={(e) => onStatusChange(e.target.value as StatusFilter)}
          className={SELECT}
        >
          <option value="all">All</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only (pending review)</option>
        </select>
      </label>
      <select
        aria-label="Source filter"
        value={source}
        onChange={(e) => onSourceChange(e.target.value)}
        className={SELECT}
      >
        <option value="all">All sources</option>
        {sources.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </>
  );
}

/** The rules under their source headings, in the order they come. */
function RuleGroups<T extends LearnedRule>({
  rules,
  sourceOf,
  renderCard,
}: {
  rules: T[];
  sourceOf: (rule: T) => string;
  renderCard: (rule: T) => ReactNode;
}) {
  const grouped: Record<string, T[]> = {};
  for (const rule of rules) (grouped[sourceOf(rule)] ??= []).push(rule);
  return (
    <div className="space-y-8">
      {Object.entries(grouped).map(([source, sourceRules]) => (
        <div key={source}>
          <h2 className="font-[family-name:var(--font-display)] font-bold text-lg mb-3 text-[var(--color-text-secondary)]">
            {source}{" "}
            <span className="text-sm font-normal text-[var(--color-text-muted)]">
              ({sourceRules.length})
            </span>
          </h2>
          <div className="space-y-2">{sourceRules.map(renderCard)}</div>
        </div>
      ))}
    </div>
  );
}

function RuleCard({
  rule,
  name,
  attributes,
  tags,
  children,
  onSetActive,
  onDelete,
}: {
  rule: LearnedRule;
  name: string;
  attributes?: Record<`data-${string}`, string>;
  tags: ReactNode;
  children: ReactNode;
  onSetActive: (active: boolean) => void;
  onDelete: () => void;
}) {
  const isPending = !rule.is_active && rule.auto_generated;
  return (
    <div
      {...attributes}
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
            <span className="font-medium text-sm">{name}</span>
            {tags}
            {rule.auto_generated && (
              <span className="text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-600">auto</span>
            )}
            {isPending && (
              <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-medium">
                needs review
              </span>
            )}
          </div>
          {children}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isPending && (
            <button
              onClick={() => onSetActive(true)}
              className="text-xs px-2 py-1 rounded cursor-pointer bg-green-600 text-white hover:bg-green-700 font-medium"
            >
              Approve
            </button>
          )}
          <button
            onClick={() => onSetActive(!rule.is_active)}
            className={`text-xs px-2 py-1 rounded cursor-pointer ${rule.is_active ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-500"}`}
          >
            {rule.is_active ? "Active" : "Disabled"}
          </button>
          <button
            onClick={onDelete}
            className="text-xs px-2 py-1 rounded bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

/** A gray tag beside a rule's name. */
export function RuleTag({ children }: { children: ReactNode }) {
  return (
    <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface)] text-[var(--color-text-muted)]">
      {children}
    </span>
  );
}

/** Says that a change failed. The native alert() would block the page. */
function ActionErrorNotice({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      role="alert"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[110] px-4 py-2 rounded-lg bg-red-600 text-white text-sm shadow-lg flex items-center gap-3"
    >
      {message}
      <button type="button" onClick={onDismiss} className="underline cursor-pointer">
        Dismiss
      </button>
    </div>
  );
}
