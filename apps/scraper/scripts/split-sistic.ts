import Database from "better-sqlite3";
import { writeFileSync } from "fs";
import { PATHS } from "./audit-paths.js";

const db = new Database(PATHS.auditDb);
const events = db
  .prepare("SELECT id FROM events WHERE source = 'sistic' ORDER BY id")
  .all() as Array<{ id: string }>;
db.close();

const half = Math.ceil(events.length / 2);
const a = events.slice(0, half).map((e) => e.id);
const b = events.slice(half).map((e) => e.id);

const aPath = PATHS.uncheckedSlice("sistic", "a");
const bPath = PATHS.uncheckedSlice("sistic", "b");
writeFileSync(aPath, JSON.stringify(a));
writeFileSync(bPath, JSON.stringify(b));
console.log("sistic A:", a.length, "→", aPath);
console.log("sistic B:", b.length, "→", bPath);
