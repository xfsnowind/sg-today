import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// #347: social:fb-photos passed whatever downloadImage returned to sharp. A
// photo URL that answers 200 with an HTML page (or bytes sharp cannot decode)
// threw out of the top-level loop: the photos after it were never written, no
// summary line was printed, and the error did not say which photo it was.
const PHOTOS = [
  { file: "photo-1-1.jpg", event: "e1", what: "html", url: "https://cdn.example.sg/html.jpg" },
  { file: "photo-1-2.jpg", event: "e1", what: "broken", url: "https://cdn.example.sg/broken.jpg" },
  { file: "photo-1-3.jpg", event: "e1", what: "good", url: "https://cdn.example.sg/good.jpg" },
];

vi.mock("../../src/lib/store/supabase.js", () => {
  const chain: Record<string, unknown> = {};
  for (const m of ["from", "select"]) chain[m] = () => chain;
  chain.in = async () => ({
    data: [{ id: "e1", source: "luma", source_url: "https://lu.ma/e1", image_url: null }],
    error: null,
  });
  return { supabase: chain };
});

// The spec/post cross-check has its own tests (fb-photos.test.ts).
vi.mock("../../src/social/fb-photos.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/social/fb-photos.js")>()),
  validatePhotos: () => [],
}));

const dir = mkdtempSync(join(tmpdir(), "fb-photos-"));
const lines: string[] = [];
let exitCode: number | undefined;

beforeAll(async () => {
  writeFileSync(join(dir, "photos.json"), JSON.stringify(PHOTOS));
  const good = await sharp({
    create: { width: 900, height: 600, channels: 3, background: "#ff6b35" },
  })
    .jpeg()
    .toBuffer();
  const bodies: Record<string, () => Response> = {
    "https://cdn.example.sg/html.jpg": () =>
      new Response("<!DOCTYPE html><html><title>Just a moment...</title></html>", {
        headers: { "content-type": "text/html; charset=UTF-8" },
      }),
    // A JPEG signature followed by bytes that are not a JPEG.
    "https://cdn.example.sg/broken.jpg": () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]), {
        headers: { "content-type": "image/jpeg" },
      }),
    "https://cdn.example.sg/good.jpg": () =>
      new Response(new Uint8Array(good), { headers: { "content-type": "image/jpeg" } }),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => bodies[url]?.() ?? new Response("not found", { status: 404 })),
  );
  const record = (...args: unknown[]) => void lines.push(args.join(" "));
  vi.spyOn(console, "log").mockImplementation(record);
  vi.spyOn(console, "warn").mockImplementation(record);
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode = code;
  }) as never);
  process.argv = ["node", "social-fb-photos.ts", dir];
  await import("../../scripts/social-fb-photos.js");
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const lineFor = (file: string) => lines.find((l) => l.includes(`✗ ${file}`));

describe("social:fb-photos: a photo that is not an image", () => {
  it("skips a 200 HTML page with a line naming the photo and its URL", () => {
    expect(lineFor("photo-1-1.jpg")).toContain("https://cdn.example.sg/html.jpg");
    expect(lines.join("\n")).toMatch(/html\.jpg.*text\/html/);
    expect(existsSync(join(dir, "photo-1-1.jpg"))).toBe(false);
  });

  it("skips bytes sharp cannot decode with a line naming the photo and its URL", () => {
    expect(lineFor("photo-1-2.jpg")).toContain("https://cdn.example.sg/broken.jpg");
    expect(existsSync(join(dir, "photo-1-2.jpg"))).toBe(false);
  });

  it("still writes the photos after them, prints the summary and exits 1", () => {
    expect(existsSync(join(dir, "photo-1-3.jpg"))).toBe(true);
    expect(lines).toContain("\n[fb-photos] 3 photo(s), 2 with errors");
    expect(exitCode).toBe(1);
  });
});
