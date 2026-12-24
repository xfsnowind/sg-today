import type { ReactNode } from "react";

/** Says that a change failed. The native alert() would block the page. */
export function ActionErrorNotice({
  message,
  onDismiss,
}: {
  message: ReactNode;
  onDismiss: () => void;
}) {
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
