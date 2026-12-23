/**
 * `social:prep` downloads each pick's photo to raw/event-N.jpg and records the
 * outcome in _persist.json. What the designer relies on: every photo is a JPEG
 * whatever format it was served in, and a photo that could not be fetched says
 * why (the HTTP status, the network error, or what sharp made of the bytes) and
 * fails the run.
 *
 * Runs in this process on a temp post dir, with fetch stubbed.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const CDN = "https://cdn.example.sg";
const EVENTS = [
  { title: "Good", image_url: `${CDN}/good.png` },
  // esplanade stores its URLs HTML-escaped; the escaped form answers 404.
  { title: "Escaped", image_url: `${CDN}/event.ashx?rev=1&amp;hash=2` },
  { title: "Gone", image_url: `${CDN}/gone.jpg` },
  { title: "Offline", image_url: `${CDN}/offline.jpg` },
  { title: "Page", image_url: `${CDN}/page.jpg` },
  { title: "Nothing", image_url: null },
];

const root = mkdtempSync(join(tmpdir(), "social-prep-"));
const post = join(root, "2027-01-16", "rednote", "weekend-essentials");
const lines: string[] = [];
const timeouts: number[] = [];
let exitCode: number | undefined;
const fetchMock = vi.fn();

beforeAll(async () => {
  mkdirSync(post, { recursive: true });
  const from = join(root, "rednote-weekend-essentials.json");
  writeFileSync(
    from,
    JSON.stringify({ events: EVENTS, dateRange: "1/16-17", releaseDate: "2027-01-16" }),
  );
  const png = await sharp({
    create: { width: 90, height: 60, channels: 3, background: "#ff6b35" },
  })
    .png()
    .toBuffer();
  const image = () =>
    new Response(new Uint8Array(png), { headers: { "content-type": "image/png" } });
  fetchMock.mockImplementation(async (url: string) => {
    if (url === `${CDN}/good.png` || url === `${CDN}/event.ashx?rev=1&hash=2`) return image();
    if (url === `${CDN}/offline.jpg`) throw new TypeError("fetch failed");
    if (url === `${CDN}/page.jpg`) return new Response("<!DOCTYPE html><html></html>");
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    timeouts.push(ms);
    return timeout(ms);
  });
  vi.spyOn(console, "log").mockImplementation((...args) => void lines.push(args.join(" ")));
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exitCode = code;
  }) as never);
  process.argv = ["node", "social-prep.ts", post, "--from", from];
  await import("../../scripts/social-prep.ts");
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const persisted = () =>
  (
    JSON.parse(readFileSync(join(post, "_persist.json"), "utf8")) as {
      events: Array<Record<string, unknown>>;
    }
  ).events;

describe("social:prep", () => {
  it("writes each photo as a JPEG and records its size", async () => {
    for (const n of [1, 2]) {
      const meta = await sharp(readFileSync(join(post, "raw", `event-${n}.jpg`))).metadata();
      expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 90, 60]);
      expect(persisted()[n - 1]).toMatchObject({
        n,
        image_file: `raw/event-${n}.jpg`,
        photo: { w: 90, h: 60 },
      });
    }
  });

  it("asks once per photo, as the site's bot, with a 20 s limit", () => {
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${CDN}/good.png`,
      `${CDN}/event.ashx?rev=1&hash=2`,
      `${CDN}/gone.jpg`,
      `${CDN}/offline.jpg`,
      `${CDN}/page.jpg`,
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init.headers).toEqual({
        "User-Agent": "Mozilla/5.0 (compatible; SGToday/1.0; +https://sgtoday.sg)",
      });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    }
    expect(timeouts).toEqual([20_000, 20_000, 20_000, 20_000, 20_000]);
  });

  it("says why a photo is missing, on the line and in _persist.json", () => {
    expect(lines).toContain(`✗ 3 Gone — HTTP 404 (${CDN}/gone.jpg)`);
    expect(lines).toContain(`✗ 4 Offline — fetch failed (${CDN}/offline.jpg)`);
    expect(lines).toContain(
      `✗ 5 Page — Input buffer contains unsupported image format (${CDN}/page.jpg)`,
    );
    expect(lines).toContain("✗ 6 Nothing — no image_url");
    expect(persisted().slice(2)).toMatchObject([
      { n: 3, image_file: null, photo: null, image_error: "HTTP 404" },
      { n: 4, image_file: null, photo: null, image_error: "fetch failed" },
      {
        n: 5,
        image_file: null,
        photo: null,
        image_error: "Input buffer contains unsupported image format",
      },
      { n: 6, image_file: null, photo: null, image_error: "no image_url" },
    ]);
    for (const n of [3, 4, 5, 6])
      expect(existsSync(join(post, "raw", `event-${n}.jpg`))).toBe(false);
  });

  it("counts the photos it could not get and exits 1", () => {
    expect(lines.at(-1)).toContain("6 events, 4 without a photo");
    expect(exitCode).toBe(1);
  });
});
