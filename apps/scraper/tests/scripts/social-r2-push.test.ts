import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { pushToR2 } from "../../scripts/social-r2-push.js";

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "r2-push-"));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

async function seed(rel: string, body = "x"): Promise<void> {
  const abs = path.join(tmpRoot, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, body);
}

function makeClient() {
  return { send: vi.fn().mockResolvedValue({}) };
}

describe("pushToR2", () => {
  it("uploads each PNG + JSON, skips caption.md", async () => {
    await seed("2026-05-18/rednote/family/cover.png", "PNG-COVER");
    await seed("2026-05-18/rednote/family/event-1.png", "PNG-EVT1");
    await seed("2026-05-18/rednote/family/post.json", '{"a":1}');
    await seed("2026-05-18/rednote/family/caption.md", "## skip me");

    const client = makeClient();
    const result = await pushToR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.uploaded).toBe(3);
    expect(result.errors).toEqual([]);
    expect(client.send).toHaveBeenCalledTimes(3);

    const keys = client.send.mock.calls.map((c) => (c[0] as PutObjectCommand).input.Key).sort();
    expect(keys).toEqual([
      "2026-05-18/rednote/family/cover.png",
      "2026-05-18/rednote/family/event-1.png",
      "2026-05-18/rednote/family/post.json",
    ]);
  });

  it("attaches correct ContentType per file", async () => {
    await seed("2026-05-18/instagram/family/cover.png");
    await seed("2026-05-18/instagram/family/post.json");

    const client = makeClient();
    await pushToR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    const calls = client.send.mock.calls.map((c) => {
      const cmd = c[0] as PutObjectCommand;
      return { key: cmd.input.Key, ct: cmd.input.ContentType };
    });
    const byKey = Object.fromEntries(calls.map((c) => [c.key, c.ct]));
    expect(byKey["2026-05-18/instagram/family/cover.png"]).toBe("image/png");
    expect(byKey["2026-05-18/instagram/family/post.json"]).toBe("application/json");
  });

  it("respects --platform scoping", async () => {
    await seed("2026-05-18/rednote/family/cover.png");
    await seed("2026-05-18/instagram/family/cover.png");

    const client = makeClient();
    const result = await pushToR2({
      date: "2026-05-18",
      platform: "instagram",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.uploaded).toBe(1);
    expect((client.send.mock.calls[0][0] as PutObjectCommand).input.Key).toBe(
      "2026-05-18/instagram/family/cover.png",
    );
  });

  it("dry-run lists files without calling send()", async () => {
    await seed("2026-05-18/rednote/family/cover.png");
    await seed("2026-05-18/rednote/family/event-1.png");

    const client = makeClient();
    const result = await pushToR2({
      date: "2026-05-18",
      dryRun: true,
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.uploaded).toBe(0);
    expect(result.skipped).toBe(2);
    expect(client.send).not.toHaveBeenCalled();
  });

  it("returns empty result for non-existent date", async () => {
    const client = makeClient();
    const result = await pushToR2({
      date: "2099-12-31",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.uploaded).toBe(0);
    expect(client.send).not.toHaveBeenCalled();
  });

  it("captures per-file errors without aborting the run", async () => {
    await seed("2026-05-18/rednote/family/cover.png", "A");
    await seed("2026-05-18/rednote/family/event-1.png", "B");

    const client = {
      send: vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("network blip")),
    };
    const result = await pushToR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.uploaded).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].error).toMatch(/network blip/);
  });

  it("pushes fb-groups/{monday}/ for --platform fb-groups, without the publisher state", async () => {
    await seed("fb-groups/2026-11-23/card-2-kids.png");
    await seed("fb-groups/2026-11-23/photo-2-1.jpg");
    await seed("fb-groups/2026-11-23/_schedule.json");
    await seed("fb-groups/2026-11-23/_published.json");

    const client = makeClient();
    const result = await pushToR2({
      date: "2026-11-23",
      platform: "fb-groups",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    const keys = client.send.mock.calls.map((c) => (c[0] as PutObjectCommand).input.Key).sort();
    expect(keys).toEqual([
      "fb-groups/2026-11-23/card-2-kids.png",
      "fb-groups/2026-11-23/photo-2-1.jpg",
    ]);
    expect(result.uploaded).toBe(2);
  });
});
