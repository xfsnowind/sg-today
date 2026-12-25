/**
 * `fb_join.py` of `/sg-today-fb-group-scout`: what the buttons of a group page say
 * about the request to join. Only its judgement runs here, never its browser.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPTS = join(
  import.meta.dirname,
  "../../../../.agents/skills/sg-today/sg-today-fb-group-scout/scripts",
);

function verdict(btn: string[], dialogs: string[] = []): string {
  const script = "import json, sys, fb_join; print(fb_join.verdict(json.loads(sys.argv[1])))";
  return execFileSync("python3", ["-B", "-c", script, JSON.stringify({ btn, dialogs })], {
    encoding: "utf8",
    env: { ...process.env, PYTHONPATH: SCRIPTS },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

describe("fb_join.verdict", () => {
  it.each<[string, string[], string[]?]>([
    ["JOINED", ["Joined"]],
    ["JOINED", ["Joined", "Joined Garden Club"]],
    ["PENDING", ["Cancel request"]],
    ["PENDING", ["Pending"]],
    ["PENDING", ["Requested"]],
    ["PENDING", ["Answer questions", "Cancel request"]],
    ["NOT JOINED", ["Join group", "Join group"]],
    ["NOT JOINED", []],
    ["DIALOG", ["Join group"], ["Answer these questions from the admins"]],
  ])("%s: %j", (expected, btn, dialogs) => {
    expect(verdict(btn, dialogs)).toBe(expected);
  });
});
