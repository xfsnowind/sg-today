/** Says that a read failed. Without it a failed read looks like an empty list (#256). */
export function ReadErrorAlert({
  what,
  message,
  className = "text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3",
}: {
  /** What the page was reading, as in "Couldn't load rules". */
  what: string;
  message: string;
  className?: string;
}) {
  return (
    <p role="alert" className={className}>
      {`Couldn't load ${what}: `}
      {message}
    </p>
  );
}
