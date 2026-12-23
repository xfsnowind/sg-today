import type { MouseEvent } from "react";

/**
 * The click handler of a control on the event card. The whole card is a link,
 * so a click on a control must not follow it, nor reach its `onClick` and count
 * as a click on the card. React passes a click in a portalled panel up to the
 * card as well.
 */
export function cardAction(run: () => void) {
  return (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  };
}
