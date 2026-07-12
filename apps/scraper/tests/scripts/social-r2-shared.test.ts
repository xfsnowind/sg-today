import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  contentTypeForKey,
  createR2Client,
  keyToLocalPath,
  toR2Key,
  walkSocialAssets,
} from "../../scripts/social-r2-shared.js";

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "r2-shared-"));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

async function touch(rel: string, body = "x"): Promise<void> {
  const abs = path.join(tmpRoot, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, body);
}

describe("walkSocialAssets", () => {
  it("yields PNG + JSON, skips caption.md", async () => {
    await touch("2026-05-18/rednote/family/cover.png");
    await touch("2026-05-18/rednote/family/event-1.png");
    await touch("2026-05-18/rednote/family/post.json", '{"x":1}');
    await touch("2026-05-18/rednote/family/caption.md", "## ignored");

    const assets = await walkSocialAssets(tmpRoot, { date: "2026-05-18" });

    expect(assets.map((a) => a.key)).toEqual([
      "2026-05-18/rednote/family/cover.png",
      "2026-05-18/rednote/family/event-1.png",
      "2026-05-18/rednote/family/post.json",
    ]);
  });

  it("attaches correct content types", async () => {
    await touch("2026-05-18/instagram/family/cover.png");
    await touch("2026-05-18/instagram/family/post.json");

    const assets = await walkSocialAssets(tmpRoot, { date: "2026-05-18" });
    const byKey = Object.fromEntries(assets.map((a) => [a.key, a.contentType]));

    expect(byKey["2026-05-18/instagram/family/cover.png"]).toBe("image/png");
    expect(byKey["2026-05-18/instagram/family/post.json"]).toBe("application/json");
  });

  it("syncs the reel/ subfolder JPGs and reel.mp4 (IG reel-first output)", async () => {
    await touch("2026-05-18/instagram/family/reel/00-cover.jpg");
    await touch("2026-05-18/instagram/family/reel/01.jpg");
    await touch("2026-05-18/instagram/family/reel.mp4", "video-bytes");
    await touch("2026-05-18/instagram/family/post.json");

    const assets = await walkSocialAssets(tmpRoot, { date: "2026-05-18" });
    const byKey = Object.fromEntries(assets.map((a) => [a.key, a.contentType]));

    expect(byKey["2026-05-18/instagram/family/reel/00-cover.jpg"]).toBe("image/jpeg");
    expect(byKey["2026-05-18/instagram/family/reel/01.jpg"]).toBe("image/jpeg");
    expect(byKey["2026-05-18/instagram/family/reel.mp4"]).toBe("video/mp4");
  });

  it("scopes to a single platform when --platform is set", async () => {
    await touch("2026-05-18/rednote/family/cover.png");
    await touch("2026-05-18/instagram/family/cover.png");

    const assets = await walkSocialAssets(tmpRoot, {
      date: "2026-05-18",
      platform: "instagram",
    });

    expect(assets.map((a) => a.key)).toEqual(["2026-05-18/instagram/family/cover.png"]);
  });

  it("scopes to a single platform+theme when both are set", async () => {
    await touch("2026-05-18/rednote/family/cover.png");
    await touch("2026-05-18/rednote/weekend-guide/cover.png");

    const assets = await walkSocialAssets(tmpRoot, {
      date: "2026-05-18",
      platform: "rednote",
      theme: "weekend-guide",
    });

    expect(assets.map((a) => a.key)).toEqual(["2026-05-18/rednote/weekend-guide/cover.png"]);
  });

  it("returns empty array when scope directory does not exist", async () => {
    const assets = await walkSocialAssets(tmpRoot, { date: "2099-12-31" });
    expect(assets).toEqual([]);
  });

  it("rejects invalid date format", async () => {
    await expect(walkSocialAssets(tmpRoot, { date: "not-a-date" })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it("skips unknown file extensions (e.g. .DS_Store, .webp)", async () => {
    await touch("2026-05-18/rednote/family/cover.png");
    await touch("2026-05-18/rednote/family/.DS_Store");
    await touch("2026-05-18/rednote/family/draft.webp");

    const assets = await walkSocialAssets(tmpRoot, { date: "2026-05-18" });

    expect(assets.map((a) => a.key)).toEqual(["2026-05-18/rednote/family/cover.png"]);
  });

  it("records file size from stat", async () => {
    await touch("2026-05-18/rednote/family/cover.png", "abcdef");

    const [asset] = await walkSocialAssets(tmpRoot, { date: "2026-05-18" });

    expect(asset.size).toBe(6);
  });
});

describe("toR2Key / keyToLocalPath", () => {
  it("round-trips a relative path", () => {
    const root = "/abs/social";
    const abs = "/abs/social/2026-05-18/rednote/family/cover.png";
    const key = toR2Key(root, abs);
    expect(key).toBe("2026-05-18/rednote/family/cover.png");
    expect(keyToLocalPath(root, key)).toBe(abs);
  });

  it("rejects a key that escapes the root dir (round-9 L9-2 path traversal)", () => {
    // A malicious remote object key must not let a pull write outside rootDir.
    expect(() => keyToLocalPath("/abs/social", "../../etc/passwd")).toThrow(/escapes root/);
    expect(() => keyToLocalPath("/abs/social", "2026-05-18/../../../evil")).toThrow(/escapes root/);
  });
});

describe("contentTypeForKey", () => {
  it("maps known extensions", () => {
    expect(contentTypeForKey("a/b/c.png")).toBe("image/png");
    expect(contentTypeForKey("a/b/c.json")).toBe("application/json");
  });
  it("falls back to octet-stream for unknown", () => {
    expect(contentTypeForKey("x.bin")).toBe("application/octet-stream");
  });
});

describe("createR2Client", () => {
  const ENV_KEYS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it("throws when env vars missing, listing all that are missing", () => {
    expect(() => createR2Client()).toThrow(/R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY/);
  });

  it("constructs a client when env vars are present", () => {
    process.env.R2_ACCOUNT_ID = "acct-xyz";
    process.env.R2_ACCESS_KEY_ID = "key-id";
    process.env.R2_SECRET_ACCESS_KEY = "secret";
    const client = createR2Client();
    expect(client).toBeDefined();
  });
});
