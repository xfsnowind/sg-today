// Download the week's Facebook post photos.
//
//   pnpm social:fb-photos -- output/social/fb-groups/2026-11-02
//
// Reads {dir}/photos.json (FbPhoto[], src/social/fb-photos.ts), looks each
// event up, takes its largest image (resolveBestImage: SISTIC og:image,
// NParks hero, …) or the entry's own `url`, and writes {dir}/{file} as a JPEG
// at most 1600px wide. Exits 1 when the spec disagrees with the posts'
// `- Photos:` lines, an image is missing or unreadable, or one is narrower than
// MIN_PHOTO_WIDTH. Open every photo afterwards: a poster with a QR code or a
// URL breaks a no-link group's rules, and no check here can see that.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { supabase } from "../src/lib/store/supabase.js";
import { resolveBestImage } from "../src/social/image-enricher.js";
import { downloadImage } from "../src/social/image.js";
import { findingLine, parseFbPost, postFiles } from "../src/social/fb-lint.js";
import { MIN_PHOTO_WIDTH, validatePhotos, type FbPhoto } from "../src/social/fb-photos.js";

const dirArg = process.argv.slice(2).find((a) => a !== "--" && !a.startsWith("--"));
if (!dirArg) {
  console.error("usage: social:fb-photos -- <fb-groups week dir>");
  process.exit(2);
}
const dir = resolve(dirArg);
const photos = JSON.parse(readFileSync(join(dir, "photos.json"), "utf8")) as FbPhoto[];
const posts = postFiles(dir).map((f) => parseFbPost(readFileSync(f, "utf8")));
const errs = validatePhotos(photos, posts);
if (errs.length) {
  for (const e of errs) console.log(`  ✗ ${findingLine(e)}`);
  process.exit(1);
}

const { data, error } = await supabase
  .from("events")
  .select("id, source, source_url, image_url")
  .in(
    "id",
    photos.map((p) => p.event),
  );
if (error) throw error;
const events = new Map(data.map((e) => [e.id as string, e]));

let failed = 0;
for (const p of photos) {
  const e = events.get(p.event);
  const url = p.url ?? (e ? await resolveBestImage(e.source, e.source_url, e.image_url) : null);
  const buf = url ? await downloadImage(url) : null;
  if (!buf) {
    failed += 1;
    console.log(
      `  ✗ ${p.file}: ${e ? `no image at ${url ?? "(none)"}` : `event ${p.event} not found`}`,
    );
    continue;
  }
  const out = await sharp(buf)
    .rotate()
    .resize({ width: 1600, withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 86 })
    .toBuffer({ resolveWithObject: true })
    .catch((err: Error) => err);
  if (out instanceof Error) {
    // One unreadable photo must not stop the rest of the week's (#347).
    failed += 1;
    console.log(`  ✗ ${p.file}: cannot read the image at ${url}: ${out.message}`);
    continue;
  }
  writeFileSync(join(dir, p.file), out.data);
  const small = out.info.width < MIN_PHOTO_WIDTH;
  if (small) failed += 1;
  console.log(
    `  ${small ? "✗" : "✓"} ${p.file} ${out.info.width}×${out.info.height} · ${p.what}` +
      (small ? ` — narrower than ${MIN_PHOTO_WIDTH}px` : ""),
  );
}
console.log(`\n[fb-photos] ${photos.length} photo(s), ${failed} with errors`);
process.exit(failed ? 1 : 0);
