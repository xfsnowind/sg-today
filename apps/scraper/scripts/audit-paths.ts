import { mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const REPO_ROOT = resolve(__dirname, "..", "..", "..");
export const TMP_DIR = resolve(REPO_ROOT, "tmp");

mkdirSync(TMP_DIR, { recursive: true });

export const tmp = (...parts: string[]) => resolve(TMP_DIR, ...parts);

export const PATHS = {
  auditDb: tmp("audit.db"),
  isRecurring: tmp("audit-is-recurring.json"),
  occurrences: tmp("audit-occurrences.json"),
  merged: tmp("audit-merged.json"),
  retryResult: tmp("audit-result-retry.json"),
  retryCandidates: tmp("audit-retry-candidates.json"),
  agentResult: (id: string | number) => tmp(`audit-result-${id}.json`),
  uncheckedSlice: (source: string, slice: string) => tmp(`unchecked-${source}-${slice}.json`),
};
