"use client";

export const runtime = "edge";

import { getScraperSchedules, type ScraperSchedule } from "@/lib/scraper-schedule";

export default function AdminScrapersPage() {
  const schedules = getScraperSchedules();
  const fast = schedules.filter((s) => s.group === "fast");
  const slow = schedules.filter((s) => s.group === "slow");
  const disabled = schedules.filter((s) => s.group === "disabled");

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-[family-name:var(--font-display)] font-bold text-2xl">
          Scraper Schedules
        </h1>
        <p className="text-sm text-[var(--color-text-muted)] mt-1">
          Cron cadence for every data source. Frequencies are <strong>read-only</strong> — edit{" "}
          <code className="text-xs bg-[var(--color-surface)] px-1.5 py-0.5 rounded">
            apps/scraper/src/index.ts
          </code>{" "}
          to change them.
        </p>
      </div>

      <ScheduleSection title="Fast scrapers" subtitle="Lightweight paginated APIs" rows={fast} />
      <ScheduleSection
        title="Slow scrapers"
        subtitle="HTML-heavy or rate-limited; visited once per day"
        rows={slow}
      />
      {disabled.length > 0 && (
        <ScheduleSection title="Disabled" subtitle="Not currently running" rows={disabled} />
      )}
    </div>
  );
}

function ScheduleSection({
  title,
  subtitle,
  rows,
}: {
  title: string;
  subtitle: string;
  rows: ScraperSchedule[];
}) {
  if (rows.length === 0) return null;
  return (
    <section className="mb-8">
      <div className="mb-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-[var(--color-text-muted)]">{subtitle}</p>
      </div>
      <div className="border border-[var(--color-border)] rounded-lg bg-white overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--color-text-muted)] border-b border-[var(--color-border)] bg-gray-50">
              <th className="px-4 py-2 font-medium">Source</th>
              <th className="px-4 py-2 font-medium">Label</th>
              <th className="px-4 py-2 font-medium">Frequency</th>
              <th className="px-4 py-2 font-medium">Cron</th>
              <th className="px-4 py-2 font-medium">Timezone</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.source}
                className={`border-b border-[var(--color-border)] last:border-0 ${row.enabled ? "" : "opacity-60"}`}
              >
                <td className="px-4 py-2 font-mono text-xs">{row.source}</td>
                <td className="px-4 py-2 text-[var(--color-text-secondary)]">{row.label}</td>
                <td className="px-4 py-2">
                  <input
                    type="text"
                    value={row.frequency}
                    readOnly
                    aria-label={`Frequency for ${row.source}`}
                    data-testid="frequency-input"
                    className="w-full text-xs px-2 py-1 rounded border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-primary)] cursor-not-allowed"
                  />
                  {row.disabledReason && (
                    <p className="text-[10px] text-[var(--color-text-muted)] mt-1">
                      {row.disabledReason}
                    </p>
                  )}
                </td>
                <td className="px-4 py-2 font-mono text-xs text-[var(--color-text-muted)]">
                  {row.cron || "—"}
                </td>
                <td className="px-4 py-2 text-xs text-[var(--color-text-muted)]">{row.timezone}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
