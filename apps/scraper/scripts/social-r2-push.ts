/**
 * Upload generated social-post assets (PNG + post.json) to Cloudflare R2.
 *
 * Caption.md stays in git — only large binary/metadata files are offloaded.
 *
 * Usage:
 *   pnpm social:r2-push -- --date 2026-05-18
 *   pnpm social:r2-push -- --date 2026-05-18 --platform rednote
 *   pnpm social:r2-push -- --date 2026-05-18 --platform rednote --theme family
 *   pnpm social:r2-push -- --date 2026-05-18 --dry-run
 *   pnpm social:r2-push -- --date 2026-11-23 --platform fb-groups   # fb-groups/{monday}/
 */
import { promises as fs } from "node:fs";
import type { S3Client } from "@aws-sdk/client-s3";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  R2_BUCKET,
  SOCIAL_ROOT,
  createR2Client,
  formatBytes,
  walkSocialAssets,
  type SocialAsset,
} from "./social-r2-shared.js";

export interface PushOpts {
  date: string;
  platform?: string;
  theme?: string;
  dryRun?: boolean;
  rootDir?: string;
  client?: S3Client;
  bucket?: string;
  logger?: (msg: string) => void;
}

export interface PushResult {
  uploaded: number;
  bytes: number;
  skipped: number;
  errors: { key: string; error: string }[];
}

export async function pushToR2(opts: PushOpts): Promise<PushResult> {
  const rootDir = opts.rootDir ?? SOCIAL_ROOT;
  const bucket = opts.bucket ?? R2_BUCKET;
  const log = opts.logger ?? ((m) => console.log(m));

  const assets = await walkSocialAssets(rootDir, {
    date: opts.date,
    platform: opts.platform,
    theme: opts.theme,
  });

  if (assets.length === 0) {
    log(`[r2-push] no assets found for date=${opts.date}`);
    return { uploaded: 0, bytes: 0, skipped: 0, errors: [] };
  }

  const totalBytes = assets.reduce((sum, a) => sum + a.size, 0);
  log(
    `[r2-push] ${assets.length} files, ${formatBytes(totalBytes)} → ` +
      `r2://${bucket}/ (date=${opts.date}${opts.platform ? `, platform=${opts.platform}` : ""}${opts.theme ? `, theme=${opts.theme}` : ""})`,
  );

  if (opts.dryRun) {
    for (const a of assets) {
      log(`  [dry-run] PUT ${a.key} (${formatBytes(a.size)})`);
    }
    return { uploaded: 0, bytes: 0, skipped: assets.length, errors: [] };
  }

  const client = opts.client ?? createR2Client();
  const errors: { key: string; error: string }[] = [];
  let uploaded = 0;
  let bytes = 0;

  for (const asset of assets) {
    try {
      await uploadOne(client, bucket, asset);
      uploaded += 1;
      bytes += asset.size;
      log(`  PUT ${asset.key} (${formatBytes(asset.size)})`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ key: asset.key, error: message });
      log(`  FAIL ${asset.key}: ${message}`);
    }
  }

  log(
    `[r2-push] done: ${uploaded}/${assets.length} uploaded (${formatBytes(bytes)})${errors.length ? `, ${errors.length} failed` : ""}`,
  );
  return { uploaded, bytes, skipped: 0, errors };
}

async function uploadOne(client: S3Client, bucket: string, asset: SocialAsset): Promise<void> {
  const body = await fs.readFile(asset.absPath);
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: asset.key,
      Body: body,
      ContentType: asset.contentType,
      ContentLength: asset.size,
    }),
  );
}

function parseArgs(argv: string[]): PushOpts {
  const args: Partial<PushOpts> = {};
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
      case "--dry-run":
        args.dryRun = true;
        break;
      default:
        throw new Error(`Unknown arg: ${flag}`);
    }
  }
  if (!args.date) {
    throw new Error(
      "--date YYYY-MM-DD is required. Example: pnpm social:r2-push -- --date 2026-05-18",
    );
  }
  return args as PushOpts;
}

const isEntrypoint = import.meta.url === `file://${process.argv[1]}`;
if (isEntrypoint) {
  pushToR2(parseArgs(process.argv.slice(2)))
    .then((result) => {
      if (result.errors.length) process.exit(1);
    })
    .catch((err) => {
      console.error(`[r2-push] error: ${err instanceof Error ? err.message : err}`);
      process.exit(1);
    });
}
