import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";

const RAW = "output/social/2026-09-04/instagram/weekend-essentials/raw";

for (const i of [1, 2]) {
  const pngPath = `${RAW}/event-${i}.png`;
  const jpgPath = `${RAW}/event-${i}.jpg`;
  const buf = readFileSync(pngPath);
  const meta = await sharp(buf).metadata();
  console.log(`event-${i}.png: ${meta.width}x${meta.height} hasAlpha=${meta.hasAlpha}`);
  const jpgBuf = await sharp(buf)
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92 })
    .toBuffer();
  writeFileSync(jpgPath, jpgBuf);
  console.log(`  -> wrote ${jpgPath}`);
}

for (const i of [3, 4, 5, 6, 7, 8, 9]) {
  const p = `${RAW}/event-${i}.jpg`;
  const meta = await sharp(readFileSync(p)).metadata();
  console.log(
    `event-${i}.jpg: ${meta.width}x${meta.height} aspect=${(meta.width / meta.height).toFixed(2)}`,
  );
}
