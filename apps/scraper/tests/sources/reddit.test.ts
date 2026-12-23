import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/lib/store/supabase.js", () => ({ supabase: {} }));
vi.mock("../../src/lib/store/upsert.js", () => ({
  upsertEvents: vi.fn().mockResolvedValue({ created: 0, updated: 0 }),
}));
vi.mock("../../src/lib/category/categorize.js", () => ({
  categorizeEvent: vi.fn().mockReturnValue("community"),
}));

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

import { upsertEvents } from "../../src/lib/store/upsert.js";
import { scrapeReddit } from "../../src/sources/reddit.js";

function makeRedditPost(overrides: Record<string, unknown> = {}) {
  const recentTimestamp = Date.now() / 1000 - 3600; // 1 hour ago
  return {
    data: {
      id: "abc123",
      title: "Weekend Music Festival at Marina Bay",
      selftext: "Come join us for an amazing music festival this weekend!",
      created_utc: recentTimestamp,
      url: "https://www.example.com/tickets",
      permalink: "/r/singapore/comments/abc123/weekend_music_festival/",
      thumbnail: "https://i.redd.it/thumb123.jpg",
      ...overrides,
    },
  };
}

function makeRedditResponse(posts: unknown[]) {
  return {
    data: {
      children: posts,
    },
  };
}

describe("scrapeReddit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("scrapes events from multiple subreddits", async () => {
    const post1 = makeRedditPost({
      id: "post1",
      title: "Concert at Esplanade",
    });
    const post2 = makeRedditPost({
      id: "post2",
      title: "Workshop in Bugis",
    });

    const response1 = makeRedditResponse([post1]);
    const response2 = makeRedditResponse([post2]);

    // scrapeReddit fetches from 2 subreddits: singapore and askSingapore
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response1),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response2),
      });

    const result = await scrapeReddit();

    expect(result.found).toBe(2);
    expect(upsertEvents).toHaveBeenCalledTimes(1);

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents).toHaveLength(2);

    // Verify event shape
    const evt1 = insertedEvents[0];
    expect(evt1.title).toBe("Concert at Esplanade");
    expect(evt1.source).toBe("reddit");
    expect(evt1.source_id).toBe("post1");
    expect(evt1.is_free).toBe(true);
    expect(evt1.source_url).toContain("reddit.com");
    expect(evt1.description).toContain("amazing music festival");
    expect(evt1.image_url).toBe("https://i.redd.it/thumb123.jpg");
    expect(evt1.ticket_url).toBe("https://www.example.com/tickets");
  });

  it("filters out posts older than 7 days", async () => {
    const oldTimestamp = Date.now() / 1000 - 8 * 86400; // 8 days ago
    const recentPost = makeRedditPost({ id: "recent" });
    const oldPost = makeRedditPost({ id: "old", created_utc: oldTimestamp });

    const response = makeRedditResponse([recentPost, oldPost]);

    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(response),
    });

    const result = await scrapeReddit();

    // 2 subreddits, each with 1 recent post (old post filtered)
    // Both subreddits get same response, so 2 recent posts total
    expect(result.found).toBe(2);
  });

  it("sets ticket_url to null for reddit-internal URLs", async () => {
    const post = makeRedditPost({
      id: "selfpost",
      url: "https://www.reddit.com/r/singapore/comments/selfpost/test/",
    });

    const response = makeRedditResponse([post]);
    const emptyResponse = makeRedditResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeReddit();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].ticket_url).toBeNull();
  });

  it("handles non-http thumbnails by setting image_url to null", async () => {
    const post = makeRedditPost({
      id: "nothumb",
      thumbnail: "self",
    });

    const response = makeRedditResponse([post]);
    const emptyResponse = makeRedditResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeReddit();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].image_url).toBeNull();
  });

  it("returns zeros when no posts match", async () => {
    const emptyResponse = makeRedditResponse([]);

    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(emptyResponse),
    });

    const result = await scrapeReddit();

    expect(result).toEqual({ found: 0, created: 0, updated: 0 });
  });

  it("continues to next subreddit on HTTP error", async () => {
    const post = makeRedditPost({ id: "from-ask" });
    const response = makeRedditResponse([post]);

    // First subreddit fails, second succeeds
    mockFetch.mockResolvedValueOnce({ ok: false, status: 429 }).mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve(response),
    });

    const result = await scrapeReddit();

    // Only the second subreddit's post should be included
    expect(result.found).toBe(1);
  });

  it("fetches from correct subreddit URLs with correct user agent", async () => {
    const emptyResponse = makeRedditResponse([]);

    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(emptyResponse),
    });

    await scrapeReddit();

    expect(mockFetch).toHaveBeenCalledTimes(2);

    const [url1, opts1] = mockFetch.mock.calls[0];
    expect(url1).toContain("reddit.com/r/singapore/search.json");
    expect(url1).toContain("restrict_sr=1");
    expect(url1).toContain("sort=new");
    expect(url1).toContain("limit=50");
    expect(opts1.headers["User-Agent"]).toBe("SGToday/1.0");

    const [url2] = mockFetch.mock.calls[1];
    expect(url2).toContain("reddit.com/r/askSingapore/search.json");
  });

  it("truncates description to 500 characters", async () => {
    const longText = "A".repeat(1000);
    const post = makeRedditPost({
      id: "longpost",
      selftext: longText,
    });

    const response = makeRedditResponse([post]);
    const emptyResponse = makeRedditResponse([]);

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(response),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(emptyResponse),
      });

    await scrapeReddit();

    const insertedEvents = (upsertEvents as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(insertedEvents[0].description).toHaveLength(500);
  });
});
