import type { SelectedEvent, GeneratedText, PostOutput } from "../types.js";
import { CATEGORY_GRADIENTS } from "@sg-today/types";
import {
  createCoverImage,
  createEventSlide,
  createCtaImage,
  downloadImage,
  ensureOutputDir,
} from "../image.js";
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
): Promise<PostOutput> {
  ensureOutputDir(outputDir);

  // Download all event images in parallel
  const imageBuffers = await Promise.all(
    events.map((e) => (e.image_url ? downloadImage(e.image_url) : Promise.resolve(null))),
  );

  // Cover image — use first available event image
  const firstImage = imageBuffers.find((b) => b !== null) ?? null;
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
      e.title,
      e.venue,
      e.time,
      e.price,
      imageBuffers[i],
      gradient,
      emoji,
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
