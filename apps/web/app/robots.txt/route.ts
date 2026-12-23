import { SITE_URL } from "@/lib/page-metadata";

export const runtime = "edge";

// Content Signals (contentsignals.org / draft-romm-aipref-contentsignals).
// Declares site-owner preferences for how this content may be used by
// automated systems, in three orthogonal categories:
//   - search:    classic search-index inclusion (also covers Google AI
//                Overviews surfaces) → yes, we want to be found
//   - ai-input:  real-time LLM/agent retrieval that cites the source with
//                a link (RAG, agent answers) → yes, this is the whole point
//                of llms.txt + the Accept: text/markdown twin
//   - ai-train:  one-shot ingest into a training corpus, no attribution
//                or back-traffic → no, that conflicts with our "drive
//                traffic to publishers" stance documented in /faq + /about
const CONTENT_SIGNAL = "Content-Signal: ai-train=no, search=yes, ai-input=yes";

// Bots with explicit allow blocks. Each gets a copy of CONTENT_SIGNAL
// because robots.txt precedence rules say a UA that matches its own
// block ignores directives from User-agent: *.
const AI_BOT_USER_AGENTS = [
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

function buildBody(): string {
  const blocks: string[] = [];

  blocks.push(
    [
      "User-agent: *",
      CONTENT_SIGNAL,
      "Allow: /",
      "Disallow: /admin/",
      "Disallow: /api/",
      "Disallow: /*?mockDate=",
    ].join("\n"),
  );

  for (const ua of AI_BOT_USER_AGENTS) {
    blocks.push([`User-agent: ${ua}`, CONTENT_SIGNAL, "Allow: /"].join("\n"));
  }

  blocks.push(`Sitemap: ${SITE_URL}/sitemap.xml`);

  return blocks.join("\n\n") + "\n";
}

export async function GET(): Promise<Response> {
  return new Response(buildBody(), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
