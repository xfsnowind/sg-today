/** The width from which pages use their desktop layout, in CSS pixels. */
export const SM_MIN_PX = 640;

/** For handlers. A component that renders by it uses `useMediaQuery`. */
export function isSmViewport(): boolean {
  return window.innerWidth >= SM_MIN_PX;
}
