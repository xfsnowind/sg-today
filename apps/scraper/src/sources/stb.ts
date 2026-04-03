export async function scrapeSTB(): Promise<{ found: number; created: number; updated: number }> {
  console.log("[stb] STB TIH API discontinued (July 2025). Skipping.");
  return { found: 0, created: 0, updated: 0 };
}
