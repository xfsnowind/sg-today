/**
 * Download social-post assets (PNG + post.json) from Cloudflare R2 to local.
 *
 * Used at publish time to materialise images that aren't tracked in git.
 *
 * Usage:
 *   pnpm social:r2-pull -- --date 2026-05-18
 *   pnpm social:r2-pull -- --date 2026-05-18 --platform rednote --theme family
 *   pnpm social:r2-pull -- --date 2026-05-18 --force   # overwrite local files
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { S3Client, _Object } from "@aws-sdk/client-s3";
import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import {
  R2_BUCKET,
  SOCIAL_ROOT,
  createR2Client,
  formatBytes,
  keyToLocalPath,
} from "./social-r2-shared.js";

export interface PullOpts {
  date: string;
  platform?: string;
  theme?: string;
  force?: boolean;
  rootDir?: string;
  client?: S3Client;
  bucket?: string;
  logger?: (msg: string) => void;
}

export interface PullResult {
  downloaded: number;
  skipped: number;
  bytes: number;
  errors: { key: string; error: string }[];
}

export async function pullFromR2(opts: PullOpts): Promise<PullResult> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date)) {
    throw new Error(`Invalid --date: expected YYYY-MM-DD, got "${opts.date}"`);
  }

  const rootDir = opts.rootDir ?? SOCIAL_ROOT;
  const bucket = opts.bucket ?? R2_BUCKET;
  const log = opts.logger ?? ((m) => console.log(m));
  const client = opts.client ?? createR2Client();

  const prefix = buildPrefix(opts);
  const keys = await listAllKeys(client, bucket, prefix);

  if (keys.length === 0) {
    log(`[r2-pull] no objects found under r2://${bucket}/${prefix}`);
    return { downloaded: 0, skipped: 0, bytes: 0, errors: [] };
  }

  log(`[r2-pull] ${keys.length} objects under r2://${bucket}/${prefix}`);

  const errors: { key: string; error: string }[] = [];
  let downloaded = 0;
  let skipped = 0;
  let bytes = 0;

  for (const key of keys) {
    const localPath = keyToLocalPath(rootDir, key);
    if (!opts.force && (await exists(localPath))) {
      skipped += 1;
      log(`  SKIP ${key} (exists locally; use --force to overwrite)`);
      continue;
    }
    try {
      const size = await downloadOne(client, bucket, key, localPath);
      downloaded += 1;
      bytes += size;
      log(`  GET ${key} (${formatBytes(size)})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ key, error: message });
      log(`  FAIL ${key}: ${message}`);
    }
  }

  log(
    `[r2-pull] done: ${downloaded} downloaded (${formatBytes(bytes)}), ${skipped} skipped${errors.length ? `, ${errors.length} failed` : ""}`,
  );
  return { downloaded, skipped, bytes, errors };
}

function buildPrefix(opts: PullOpts): string {
  const parts = [opts.date];
  if (opts.platform) parts.push(opts.platform);
  if (opts.platform && opts.theme) parts.push(opts.theme);
  return `${parts.join("/")}/`;
}

async function listAllKeys(client: S3Client, bucket: string, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const resp = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const obj of resp.Contents ?? ([] as _Object[])) {
      if (obj.Key) keys.push(obj.Key);
    }
    continuationToken = resp.IsTruncated ? resp.NextContinuationToken : undefined;
  } while (continuationToken);
  keys.sort();
  return keys;
}

async function downloadOne(
  client: S3Client,
  bucket: string,
  key: string,
  localPath: string,
): Promise<number> {
  const resp = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const body = resp.Body;
  if (!body) throw new Error("empty response body");

  await fs.mkdir(path.dirname(localPath), { recursive: true });

  // Body is a Node Readable in node runtime; convert via streaming.
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer | Uint8Array>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  await fs.writeFile(localPath, buf);
  return buf.length;
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

function parseArgs(argv: string[]): PullOpts {
  const args: Partial<PullOpts> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    switch (flag) {
      case "--":
        continue;
      case "--date":
        args.date = argv[++i];
        break;
      case "--platform":
        args.platform = argv[++i];
        break;
      case "--theme":
        args.theme = argv[++i];
        break;
      case "--force":
        args.force = true;
        break;
      default:
        throw new Error(`Unknown arg: ${flag}`);
    }
  }
  if (!args.date) {
    throw new Error(
      "--date YYYY-MM-DD is required. Example: pnpm social:r2-pull -- --date 2026-05-18",
    );
  }
  return args as PullOpts;
}

const isEntrypoint = import.meta.url === `file://${process.argv[1]}`;
if (isEntrypoint) {
  pullFromR2(parseArgs(process.argv.slice(2)))
    .then((result) => {
      if (result.errors.length) process.exit(1);
    })
    .catch((err) => {
      console.error(`[r2-pull] error: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    });
}
