import { Readable } from "node:stream";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { pullFromR2 } from "../../scripts/social-r2-pull.js";

let tmpRoot: string;

beforeEach(async () => {
  tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "r2-pull-"));
});

afterEach(async () => {
  await fs.rm(tmpRoot, { recursive: true, force: true });
});

function bodyStream(content: string | Buffer): Readable {
  const buf = typeof content === "string" ? Buffer.from(content) : content;
  return Readable.from([buf]);
}

interface MockResponse {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  list?: { Contents?: { Key: string }[]; IsTruncated?: boolean; NextContinuationToken?: string };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body?: Readable;
}

function makeClient(responses: MockResponse[]) {
  let i = 0;
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    send: vi.fn(async (cmd: any) => {
      const resp = responses[i++];
      if (!resp) throw new Error(`unexpected send call #${i}`);
      if (cmd instanceof ListObjectsV2Command) return resp.list ?? {};
      if (cmd instanceof GetObjectCommand) return { Body: resp.body };
      throw new Error(`unexpected command type`);
    }),
  };
}

describe("pullFromR2", () => {
  it("lists then downloads each object, writing to the right local path", async () => {
    const client = makeClient([
      {
        list: {
          Contents: [
            { Key: "2026-05-18/rednote/family/cover.png" },
            { Key: "2026-05-18/rednote/family/post.json" },
          ],
        },
      },
      { body: bodyStream("PNG-COVER") },
      { body: bodyStream('{"a":1}') },
    ]);

    const result = await pullFromR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(2);
    expect(result.errors).toEqual([]);
    expect(
      await fs.readFile(path.join(tmpRoot, "2026-05-18/rednote/family/cover.png"), "utf8"),
    ).toBe("PNG-COVER");
    expect(
      await fs.readFile(path.join(tmpRoot, "2026-05-18/rednote/family/post.json"), "utf8"),
    ).toBe('{"a":1}');
  });

  it("uses the right prefix for date+platform+theme scoping", async () => {
    const client = makeClient([{ list: { Contents: [] } }]);

    await pullFromR2({
      date: "2026-05-18",
      platform: "rednote",
      theme: "family",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    const cmd = client.send.mock.calls[0][0] as ListObjectsV2Command;
    expect(cmd.input.Prefix).toBe("2026-05-18/rednote/family/");
  });

  it("skips local files that already exist unless --force", async () => {
    const existing = path.join(tmpRoot, "2026-05-18/rednote/family/cover.png");
    await fs.mkdir(path.dirname(existing), { recursive: true });
    await fs.writeFile(existing, "OLD-CONTENT");

    const client = makeClient([
      {
        list: {
          Contents: [{ Key: "2026-05-18/rednote/family/cover.png" }],
        },
      },
    ]);

    const result = await pullFromR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(0);
    expect(result.skipped).toBe(1);
    expect(await fs.readFile(existing, "utf8")).toBe("OLD-CONTENT");
  });

  it("overwrites existing files when --force is set", async () => {
    const existing = path.join(tmpRoot, "2026-05-18/rednote/family/cover.png");
    await fs.mkdir(path.dirname(existing), { recursive: true });
    await fs.writeFile(existing, "OLD");

    const client = makeClient([
      {
        list: {
          Contents: [{ Key: "2026-05-18/rednote/family/cover.png" }],
        },
      },
      { body: bodyStream("NEW") },
    ]);

    const result = await pullFromR2({
      date: "2026-05-18",
      force: true,
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(1);
    expect(result.skipped).toBe(0);
    expect(await fs.readFile(existing, "utf8")).toBe("NEW");
  });

  it("returns empty result when nothing under prefix", async () => {
    const client = makeClient([{ list: { Contents: [] } }]);

    const result = await pullFromR2({
      date: "2099-12-31",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(0);
    expect(result.skipped).toBe(0);
  });

  it("handles paginated list responses", async () => {
    const client = makeClient([
      {
        list: {
          Contents: [{ Key: "2026-05-18/a/b/cover.png" }],
          IsTruncated: true,
          NextContinuationToken: "tok-2",
        },
      },
      {
        list: {
          Contents: [{ Key: "2026-05-18/a/b/event-1.png" }],
        },
      },
      { body: bodyStream("A") },
      { body: bodyStream("B") },
    ]);

    const result = await pullFromR2({
      date: "2026-05-18",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(2);
    const secondList = client.send.mock.calls[1][0] as ListObjectsV2Command;
    expect(secondList.input.ContinuationToken).toBe("tok-2");
  });

  it("rejects invalid date format", async () => {
    const client = makeClient([]);
    await expect(
      pullFromR2({
        date: "bad",
        rootDir: tmpRoot,
        bucket: "test-bucket",
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        client: client as any,
        logger: () => {},
      }),
    ).rejects.toThrow(/YYYY-MM-DD/);
  });
});

describe("pullFromR2 — fb-groups", () => {
  it("lists fb-groups/{monday}/ and writes each object to the same relative path", async () => {
    const client = makeClient([
      {
        list: {
          Contents: [
            { Key: "fb-groups/2026-11-23/card-2-kids.png" },
            { Key: "fb-groups/2026-11-23/photo-2-1.jpg" },
          ],
        },
      },
      { body: bodyStream("CARD") },
      { body: bodyStream("PHOTO") },
    ]);

    const result = await pullFromR2({
      date: "2026-11-23",
      platform: "fb-groups",
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    const list = client.send.mock.calls[0][0] as ListObjectsV2Command;
    expect(list.input.Prefix).toBe("fb-groups/2026-11-23/");
    expect(result.downloaded).toBe(2);
    expect(
      await fs.readFile(path.join(tmpRoot, "fb-groups/2026-11-23/card-2-kids.png"), "utf8"),
    ).toBe("CARD");
  });

  // A pulled _schedule.json arms the week on whatever Mac runs the --due job,
  // without the owner's go-ahead; a --force pull of an older _published.json
  // makes posts that already went up look due again. Push never sends them,
  // and pull never writes them even if they reached R2 some other way.
  it("never writes the publisher's _schedule.json / _published.json, even with --force", async () => {
    const client = makeClient([
      {
        list: {
          Contents: [
            { Key: "fb-groups/2026-11-23/_published.json" },
            { Key: "fb-groups/2026-11-23/_schedule.json" },
            { Key: "fb-groups/2026-11-23/card-2-kids.png" },
          ],
        },
      },
      { body: bodyStream("CARD") },
    ]);

    const result = await pullFromR2({
      date: "2026-11-23",
      platform: "fb-groups",
      force: true,
      rootDir: tmpRoot,
      bucket: "test-bucket",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      client: client as any,
      logger: () => {},
    });

    expect(result.downloaded).toBe(1);
    expect(result.skipped).toBe(2);
    expect(client.send).toHaveBeenCalledTimes(2); // one list, one GET
    await expect(
      fs.stat(path.join(tmpRoot, "fb-groups/2026-11-23/_schedule.json")),
    ).rejects.toThrow();
    await expect(
      fs.stat(path.join(tmpRoot, "fb-groups/2026-11-23/_published.json")),
    ).rejects.toThrow();
  });
});
