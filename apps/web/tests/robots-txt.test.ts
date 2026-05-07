import { describe, it, expect } from "vitest";
import { GET } from "@/app/robots.txt/route";

async function getBody(): Promise<string> {
  const res = await GET();
  return res.text();
}

describe("GET /robots.txt", () => {
  it("returns text/plain with cache headers", async () => {
    const res = await GET();
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toMatch(/max-age/);
  });

  it("declares Content-Signal preferences in the catch-all block", async () => {
    const body = await getBody();
    expect(body).toMatch(/User-agent: \*\nContent-Signal: ai-train=no, search=yes, ai-input=yes/);
  });

  it("repeats Content-Signal in every AI-bot block so per-UA precedence applies", async () => {
    // robots.txt precedence: a bot that has its own User-agent block uses
    // ONLY that block — directives from User-agent: * are ignored. So the
    // signal must appear in every AI-bot group, not only in the catch-all.
    const body = await getBody();
    const blocks = body.split("\n\n");
    const aiBots = [
      "GPTBot",
      "OAI-SearchBot",
      "ChatGPT-User",
      "ClaudeBot",
      "Claude-Web",
      "anthropic-ai",
      "PerplexityBot",
      "Perplexity-User",
      "Google-Extended",
      "Applebot-Extended",
      "CCBot",
      "Bytespider",
      "Amazonbot",
    ];
    for (const ua of aiBots) {
      const block = blocks.find((b) => b.startsWith(`User-agent: ${ua}\n`));
      expect(block, `block for ${ua}`).toBeDefined();
      expect(block).toContain("Content-Signal: ai-train=no, search=yes, ai-input=yes");
    }
  });

  it("preserves the existing catch-all disallows", async () => {
    const body = await getBody();
    expect(body).toContain("Disallow: /admin/");
    expect(body).toContain("Disallow: /api/");
    expect(body).toContain("Disallow: /*?mockDate=");
  });

  it("keeps Allow: / on per-bot blocks", async () => {
    const body = await getBody();
    expect(body).toMatch(/User-agent: GPTBot\n[\s\S]*?Allow: \//);
    expect(body).toMatch(/User-agent: ClaudeBot\n[\s\S]*?Allow: \//);
  });

  it("advertises the sitemap", async () => {
    const body = await getBody();
    expect(body).toContain("Sitemap: https://sgtoday.sg/sitemap.xml");
  });

  it("ends with a trailing newline", async () => {
    const body = await getBody();
    expect(body.endsWith("\n")).toBe(true);
  });
});
