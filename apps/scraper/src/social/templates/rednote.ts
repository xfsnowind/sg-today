import type { SelectedEvent, GeneratedText, PostOutput } from "../types.js";
import type { TitleOverrides } from "../translate.js";

const CATEGORY_GRADIENTS: Record<string, [string, string]> = {
  music: ["#f0e8ff", "#e8f0ff"],
  food: ["#fff5e0", "#fff0e0"],
  sports: ["#e0fff5", "#e0f5ff"],
  arts: ["#e0f0ff", "#ece0ff"],
  workshops: ["#fff0e0", "#fff5e0"],
  family: ["#ffe8f0", "#ffe0e8"],
  free: ["#e0fff5", "#e8fff0"],
  others: ["#f0f0f0", "#e8e8e8"],
};
import {
  createCoverImage,
  createEventSlide,
  createCtaImage,
  downloadImage,
  ensureOutputDir,
} from "../image.js";
import { resolveTitleZh, localizeTimeZh } from "../translate.js";
import { resolveOverridesForOutput } from "../translation-loader.js";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const CATEGORY_EMOJI: Record<string, string> = {
  music: "🎵",
  food: "🍜",
  arts: "🎨",
  sports: "⚽",
  family: "👨‍👩‍👧",
  free: "🆓",
  workshops: "🎓",
  others: "📅",
};

export async function generateRednotePost(
  outputDir: string,
  events: SelectedEvent[],
  text: GeneratedText,
  dateRange: string,
  theme: string,
  overrides: TitleOverrides = {},
): Promise<PostOutput> {
  ensureOutputDir(outputDir);

  // Auto-pick translation overrides from the output dir (translations.json)
  // unless caller provided explicit ones.
  const effectiveOverrides =
    Object.keys(overrides).length > 0 ? overrides : resolveOverridesForOutput(outputDir);

  // Download all event images in parallel, then filter out events with failed downloads
  const rawBuffers = await Promise.all(
    events.map((e) => (e.image_url ? downloadImage(e.image_url) : Promise.resolve(null))),
  );
  const validPairs = events
    .map((e, i) => ({ event: e, buffer: rawBuffers[i] }))
    .filter((p) => p.buffer !== null);
  events = validPairs.map((p) => p.event);
  const imageBuffers = validPairs.map((p) => p.buffer);

  // Resolve Chinese titles via overrides + cheap heuristics
  const zhTitles = events.map((e) =>
    resolveTitleZh({ title: e.title, sourceUrl: e.source_url }, effectiveOverrides),
  );

  // Cover image — use first available event image
  const firstImage = imageBuffers[0] ?? null;
  const coverBuf = await createCoverImage("rednote", text.title, dateRange, firstImage);
  writeFileSync(join(outputDir, "cover.png"), coverBuf);

  // Event slides
  const imageFiles: string[] = ["cover.png"];
  const eventOutputs: PostOutput["events"] = [];

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const cat = e.category[0] ?? "others";
    const gradient = (CATEGORY_GRADIENTS[cat] ?? ["#f0f0f0", "#e8e8e8"]) as [string, string];
    const emoji = CATEGORY_EMOJI[cat] ?? "📅";
    const fileName = `event-${i + 1}.png`;

    const slideBuf = await createEventSlide(
      "rednote",
      i + 1,
      events.length,
      zhTitles[i],
      e.venue,
      localizeTimeZh(e.time),
      e.price,
      imageBuffers[i],
      gradient,
      emoji,
      cat,
    );
    writeFileSync(join(outputDir, fileName), slideBuf);
    imageFiles.push(fileName);

    eventOutputs.push({
      title: e.title,
      venue: e.venue,
      time: e.time,
      price: e.price,
      category: e.category,
      source_url: e.source_url,
      image_file: fileName,
      has_original_image: imageBuffers[i] !== null,
    });
  }

  // CTA image
  const ctaBuf = await createCtaImage("rednote");
  writeFileSync(join(outputDir, "cta.png"), ctaBuf);
  imageFiles.push("cta.png");

  const post: PostOutput = {
    platform: "rednote",
    theme: theme as PostOutput["theme"],
    generated_at: new Date().toISOString(),
    date_range: dateRange,
    title: text.title,
    text: text.text,
    tags: text.tags,
    hook_style: text.hook_style,
    highlight_event: text.highlight_event,
    images: imageFiles,
    events: eventOutputs,
  };

  writeFileSync(join(outputDir, "post.json"), JSON.stringify(post, null, 2));
  return post;
}
