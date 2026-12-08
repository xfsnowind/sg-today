import { describe, it, expect, vi } from "vitest";
import {
  dispatchScrape,
  listRunsSince,
  GITHUB_USER_AGENT,
} from "../../../../workers/scraper-trigger/src/github.js";

const REPO = "owner/repo";
const TOKEN = "github_pat_test";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// GitHub rejects API calls without a User-Agent, and the fine-grained PAT is a
// Bearer token. Both headers on every call.
function expectGitHubHeaders(init: RequestInit | undefined) {
  const h = new Headers(init?.headers);
  expect(h.get("authorization")).toBe(`Bearer ${TOKEN}`);
  expect(h.get("accept")).toBe("application/vnd.github+json");
  expect(h.get("x-github-api-version")).toBe("2022-11-28");
  expect(h.get("user-agent")).toBe(GITHUB_USER_AGENT);
}

describe("listRunsSince", () => {
  it("lists the scraper workflow's runs created since the given instant", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      json({
        total_count: 1,
        workflow_runs: [
          {
            id: 47800000001,
            event: "schedule",
            status: "completed",
            conclusion: "success",
            created_at: "2026-12-07T19:41:09Z",
            html_url: "https://github.com/owner/repo/actions/runs/47800000001",
            name: "Scraper",
          },
        ],
      }),
    );
    const runs = await listRunsSince(
      { token: TOKEN, repo: REPO, fetch: fetchMock as unknown as typeof fetch },
      "2026-12-07T19:00:00.000Z",
    );

    const [input, init] = fetchMock.mock.calls[0]!;
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(
      "https://api.github.com/repos/owner/repo/actions/workflows/scraper.yml/runs",
    );
    expect(url.searchParams.get("created")).toBe(">=2026-12-07T19:00:00.000Z");
    expect(url.searchParams.get("per_page")).toBe("100");
    expectGitHubHeaders(init);
    expect(runs).toEqual([
      {
        id: 47800000001,
        event: "schedule",
        status: "completed",
        conclusion: "success",
        createdAt: "2026-12-07T19:41:09Z",
        htmlUrl: "https://github.com/owner/repo/actions/runs/47800000001",
      },
    ]);
  });

  it("throws with the HTTP status and GitHub's message on a refusal", async () => {
    const fetchMock = vi.fn(async () => json({ message: "Bad credentials" }, 401));
    await expect(
      listRunsSince({ token: TOKEN, repo: REPO, fetch: fetchMock as unknown as typeof fetch }, "x"),
    ).rejects.toThrow(/HTTP 401.*Bad credentials/);
  });

  it("throws on a body without workflow_runs instead of reading it as an empty day", async () => {
    const fetchMock = vi.fn(async () => json({ unexpected: true }));
    await expect(
      listRunsSince({ token: TOKEN, repo: REPO, fetch: fetchMock as unknown as typeof fetch }, "x"),
    ).rejects.toThrow(/workflow_runs/);
  });
});

describe("dispatchScrape", () => {
  it("dispatches scraper.yml on main with step=all", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 204 }),
    );
    await dispatchScrape({ token: TOKEN, repo: REPO, fetch: fetchMock as unknown as typeof fetch });

    const [input, init] = fetchMock.mock.calls[0]!;
    expect(String(input)).toBe(
      "https://api.github.com/repos/owner/repo/actions/workflows/scraper.yml/dispatches",
    );
    expect(init?.method).toBe("POST");
    expectGitHubHeaders(init);
    expect(JSON.parse(String(init?.body))).toEqual({ ref: "main", inputs: { step: "all" } });
  });

  it("throws with the status when GitHub refuses the dispatch", async () => {
    const fetchMock = vi.fn(async () =>
      json({ message: "Resource not accessible by personal access token" }, 403),
    );
    await expect(
      dispatchScrape({ token: TOKEN, repo: REPO, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow(/HTTP 403.*not accessible/);
  });

  it("refuses to run without a token or repo, before any request", async () => {
    const fetchMock = vi.fn();
    await expect(
      dispatchScrape({ token: "", repo: REPO, fetch: fetchMock as unknown as typeof fetch }),
    ).rejects.toThrow(/GITHUB_TOKEN/);
    await expect(
      listRunsSince({ token: TOKEN, repo: "", fetch: fetchMock as unknown as typeof fetch }, "x"),
    ).rejects.toThrow(/GITHUB_REPO/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Workers' global fetch throws "Illegal invocation" when called with a
  // `this` (see workers/image-proxy/src/known-images.ts), so the injected fetch
  // must be called bare, never as `opts.fetch(...)`.
  it("calls the injected fetch without a receiver", async () => {
    const calledBare: boolean[] = [];
    const bareOnly = function (this: unknown) {
      calledBare.push(this === undefined);
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    await dispatchScrape({ token: TOKEN, repo: REPO, fetch: bareOnly as unknown as typeof fetch });
    await listRunsSince(
      {
        token: TOKEN,
        repo: REPO,
        fetch: async function (this: unknown) {
          calledBare.push(this === undefined);
          return json({ workflow_runs: [] });
        } as unknown as typeof fetch,
      },
      "x",
    );
    expect(calledBare).toEqual([true, true]);
  });
});
