/**
 * Shared helpers for the social-post R2 sync scripts.
 *
 * R2 acts as object storage for generated social assets — JPG/PNG covers &
 * slides (incl. the IG `reel/` 1080×1920 slides), the composed `reel-{date}.mp4`, and
 * post.json metadata. Hand-curated caption.md files stay in git — they are
 * small, reviewed, and worth carrying in source history. Binary assets are
 * large and regeneratable; offloading them keeps repo size flat.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { S3Client } from "@aws-sdk/client-s3";

export const R2_BUCKET = process.env.R2_BUCKET ?? "sgtoday-social";

export const SOCIAL_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "..",
  "output",
  "social",
);

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json",
  ".mp4": "video/mp4",
};

export interface SocialAsset {
  absPath: string;
  key: string;
  contentType: string;
  size: number;
}

export interface WalkOpts {
  date: string;
  platform?: string;
  theme?: string;
}

export async function walkSocialAssets(rootDir: string, opts: WalkOpts): Promise<SocialAsset[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date)) {
    throw new Error(`Invalid --date: expected YYYY-MM-DD, got "${opts.date}"`);
  }

  const scopeDir = path.join(
    rootDir,
    opts.date,
    opts.platform ?? "",
    opts.platform && opts.theme ? opts.theme : "",
  );

  let exists = true;
  try {
    await fs.stat(scopeDir);
  } catch {
    exists = false;
  }
  if (!exists) return [];

  const out: SocialAsset[] = [];
  await walk(scopeDir, rootDir, out);
  out.sort((a, b) => a.key.localeCompare(b.key));
  return out;
}

async function walk(dir: string, rootDir: string, out: SocialAsset[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(abs, rootDir, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const contentType = MIME_BY_EXT[ext];
    if (!contentType) continue;
    const stat = await fs.stat(abs);
    out.push({
      absPath: abs,
      key: toR2Key(rootDir, abs),
      contentType,
      size: stat.size,
    });
  }
}

export function toR2Key(rootDir: string, absPath: string): string {
  const rel = path.relative(rootDir, absPath);
  return rel.split(path.sep).join("/");
}

export function keyToLocalPath(rootDir: string, key: string): string {
  const localPath = path.join(rootDir, ...key.split("/"));
  // Containment guard (round-9 L9-2): a remote R2 object key with `../`
  // segments must not let a pull write outside rootDir. Reject any key whose
  // resolved path escapes the root.
  const resolvedRoot = path.resolve(rootDir);
  if (
    path.resolve(localPath) !== resolvedRoot &&
    !path.resolve(localPath).startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error(`R2 key escapes root dir: ${key}`);
  }
  return localPath;
}

export function contentTypeForKey(key: string): string {
  const ext = path.extname(key).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export function createR2Client(): S3Client {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const missing: string[] = [];
  if (!accountId) missing.push("R2_ACCOUNT_ID");
  if (!accessKeyId) missing.push("R2_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("R2_SECRET_ACCESS_KEY");
  if (missing.length) {
    throw new Error(
      `R2 env vars missing: ${missing.join(", ")}. ` +
        `Copy from Cloudflare dashboard (R2 → Manage API Tokens) into .env.`,
    );
  }
  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: accessKeyId!, secretAccessKey: secretAccessKey! },
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
