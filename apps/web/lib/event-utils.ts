export const NO_TIME_SOURCES = new Set([
  "esplanade",
  "natgallery",
  "sportshub",
  "visitsg",
  "onepa",
]);

export function isMidnightUtc(dateStr: string): boolean {
  const d = new Date(dateStr);
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0;
}
