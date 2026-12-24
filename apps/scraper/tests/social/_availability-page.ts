import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A recorded organiser page; its name ends in the date it was fetched. */
export const fixture = (name: string): string =>
  readFileSync(join(HERE, "fixtures", "availability", name), "utf8");

export const page = (url: string, html: string, status = 200) => ({ url, status, html });
