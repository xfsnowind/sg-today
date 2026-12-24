import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// #591: GitHub mails a failed run to the person who started it, and the daily
// deploy is started by github-actions[bot]. So the site could stay on an old
// build, with an old "today", and nobody heard of it. The last step of deploy.yml
// mails the owner. Its script runs here as it stands in the workflow file, with
// a server on localhost in the place of Resend.
const WORKFLOWS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../.github/workflows");
const DEPLOY = readFileSync(resolve(WORKFLOWS, "deploy.yml"), "utf-8");
const SCRAPER = readFileSync(resolve(WORKFLOWS, "scraper.yml"), "utf-8");

/** The YAML of each step of the deploy job. */
const STEPS = DEPLOY.split("    steps:\n")[1].split(/^(?= {6}- )/m);
const DEPLOY_STEPS = STEPS.slice(0, -1);
const MAIL_STEP = STEPS.at(-1)!;
const SCRIPT = (MAIL_STEP.split("        run: |\n")[1] ?? "").replace(/^ {10}/gm, "");

const RESEND = "https://api.resend.com/emails";
const SECRETS = { RESEND_API_KEY: "re_secret", ADMIN_EMAIL: "owner@example.com", RESEND_FROM: "" };
const RUN_URL = "https://github.com/o/r/actions/runs/7";

interface Mail {
  headers: IncomingHttpHeaders;
  body: { from: string; to: string; subject: string; text: string };
}

/** Runs the mail step after a deploy in which the steps had these outcomes. */
async function mailAfter(
  outcomes: Record<string, string>,
  { env = {}, answer = [200, "{}"] as [number, string] | null } = {},
) {
  const mails: Mail[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    mails.push({ headers: request.headers, body: JSON.parse(body) });
    if (answer) response.writeHead(answer[0]).end(answer[1]);
    else request.socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/emails`;

  expect(SCRIPT).toContain(RESEND);
  const steps = Object.fromEntries(
    Object.entries(outcomes).map(([id, outcome]) => [id, { outputs: {}, outcome }]),
  );
  const { failed, log } = await new Promise<{ failed: boolean; log: string }>((done) =>
    execFile(
      "bash",
      ["-e", "-c", SCRIPT.replace(RESEND, url)],
      {
        env: { PATH: process.env.PATH, STEPS: JSON.stringify(steps), RUN_URL, ...SECRETS, ...env },
      },
      (error, stdout, stderr) => done({ failed: error !== null, log: stdout + stderr }),
    ),
  );
  server.close();
  return { failed, log, mails };
}

describe("the mail after a failed deploy (#591)", () => {
  it("is the last step, for a failure and for the job's time limit", () => {
    // A job that runs out of time counts as cancelled, not as failed.
    expect(MAIL_STEP).toMatch(
      /^ {6}- name: .+\n {8}if: \$\{\{ failure\(\) \|\| cancelled\(\) \}\}\n/,
    );
  });

  it("can name every step before it: GitHub lists only steps with an id", () => {
    expect(DEPLOY_STEPS.length).toBeGreaterThan(0);
    for (const step of DEPLOY_STEPS) expect(step).toMatch(/^ {8}id: [a-z]+$/m);
  });

  it.each(["RESEND_API_KEY", "ADMIN_EMAIL"])("uses the %s of the scraper's digest", (name) => {
    const line = `${name}: \${{ secrets.${name} }}`;
    expect(SCRAPER).toContain(line);
    expect(MAIL_STEP).toContain(line);
  });

  it.each([
    ["failed", { checkout: "success", build: "failure", upload: "skipped" }, "build"],
    ["ran out of time", { checkout: "success", build: "cancelled", upload: "skipped" }, "build"],
    ["failed before any step had an outcome", {}, "an unknown step"],
  ])("goes to the owner with the step that %s and the run", async (_, outcomes, step) => {
    const { failed, log, mails } = await mailAfter(outcomes);
    expect({ failed, log }).toEqual({ failed: false, log: expect.stringContaining("Mail sent") });
    expect(mails).toHaveLength(1);
    expect(mails[0].headers.authorization).toBe("Bearer re_secret");
    expect(mails[0].body).toMatchObject({
      from: "SG Today <onboarding@resend.dev>",
      to: "owner@example.com",
      subject: `SG Today: the deploy failed at ${step}`,
    });
    expect(mails[0].body.text).toContain(RUN_URL);
  });

  it("comes from RESEND_FROM once that secret is set", async () => {
    const env = { RESEND_FROM: "SG Today <mail@example.com>" };
    const { mails } = await mailAfter({ build: "failure" }, { env });
    expect(mails[0].body.from).toBe(env.RESEND_FROM);
  });

  it.each(["RESEND_API_KEY", "ADMIN_EMAIL"])("says in the log that %s is missing", async (name) => {
    const { failed, log, mails } = await mailAfter({ build: "failure" }, { env: { [name]: "" } });
    expect(failed).toBe(true);
    expect(log).toMatch(new RegExp(`^::error::.*no mail was sent.*${name} is not set`, "m"));
    expect(mails).toEqual([]);
  });

  it("says in the log that Resend refused it, without a secret or an address", async () => {
    const refusal = '{"message":"You can only send to your own address (someone@example.org)"}';
    const { failed, log } = await mailAfter({ build: "failure" }, { answer: [403, refusal] });
    expect(failed).toBe(true);
    expect(log).toMatch(/^::error::.*no mail was sent.*403.*You can only send/m);
    expect(log).not.toMatch(/re_secret|@example/);
  });

  it("says in the log that Resend gave no answer", async () => {
    const { failed, log } = await mailAfter({ build: "failure" }, { answer: null });
    expect(failed).toBe(true);
    expect(log).toMatch(/^::error::.*no mail was sent.*no answer/m);
  });
});
