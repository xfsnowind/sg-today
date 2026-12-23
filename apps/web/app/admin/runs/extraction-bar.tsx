/** sm on a run card, md in the session list, lg across an open session. */
const BAR_CLASS = {
  sm: "flex h-1.5 w-20 rounded-full overflow-hidden bg-gray-100 shrink-0",
  md: "flex h-1.5 w-28 rounded-full overflow-hidden bg-gray-100",
  lg: "flex h-2 flex-1 rounded-full overflow-hidden bg-gray-100",
};

/** How the dates of `total` events were read. `total` is not zero. */
export function ExtractionBar({
  ok,
  midnight,
  needs,
  total,
  size,
}: {
  ok: number;
  /** Events with a date and no time. */
  midnight: number;
  /** Events the AI could not settle. */
  needs: number;
  total: number;
  size: keyof typeof BAR_CLASS;
}) {
  return (
    <div className={BAR_CLASS[size]}>
      <div className="bg-green-500 h-full" style={{ width: `${(ok / total) * 100}%` }} />
      <div className="bg-yellow-400 h-full" style={{ width: `${(midnight / total) * 100}%` }} />
      <div className="bg-red-400 h-full" style={{ width: `${(needs / total) * 100}%` }} />
    </div>
  );
}
