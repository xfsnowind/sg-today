import { describe, it, expect } from "vitest";
import { FB_GROUPS } from "../fb-groups.js";
import { parseFbPost } from "../fb-lint.js";
import { MAX_PHOTOS, validatePhotos, type FbPhoto } from "../fb-photos.js";

const g = (slug: string) => FB_GROUPS.find((x) => x.slug === slug)!;
const post = (slug: string, photos: string[]) =>
  parseFbPost(
    `# x\n\n- Group: ${g(slug).url}\n- Image: \`card-x.png\`\n` +
      (photos.length ? `- Photos: ${photos.map((p) => `\`${p}\``).join(", ")}\n` : "") +
      `\n---\n\nHello\n`,
  );
const photo = (file: string): FbPhoto => ({ file, event: "e1", what: "x" });

describe("parseFbPost photos", () => {
  it("reads every file on the '- Photos:' line, in order", () => {
    expect(post("kids-family-events-sg", ["photo-7-1.jpg", "photo-7-2.jpg"]).photos).toEqual([
      "photo-7-1.jpg",
      "photo-7-2.jpg",
    ]);
    expect(post("kids-family-events-sg", []).photos).toEqual([]);
  });
});

describe("validatePhotos", () => {
  it("passes posts whose '- Photos:' line matches photos.json", () => {
    const posts = [
      post("kids-family-events-sg", ["photo-7-1.jpg"]),
      post("great-activities-for-kids", []),
    ];
    expect(validatePhotos([photo("photo-7-1.jpg")], posts)).toEqual([]);
  });

  it("fails a bad name, a duplicate, or a photo for a group with no post", () => {
    const posts = [post("kids-family-events-sg", ["photo-7-1.jpg"])];
    expect(validatePhotos([photo("6-1.jpg")], posts).join()).toMatch(/name/);
    expect(validatePhotos([photo("photo-7-1.jpg"), photo("photo-7-1.jpg")], posts).join()).toMatch(
      /duplicate/,
    );
    expect(validatePhotos([photo("photo-7-1.jpg"), photo("photo-9-1.jpg")], posts).join()).toMatch(
      /no post/,
    );
  });

  // The card plus three photos fills Facebook's grid; a fifth image only adds "+1".
  it(`fails more than ${MAX_PHOTOS} photos for one post`, () => {
    const files = ["photo-7-1.jpg", "photo-7-2.jpg", "photo-7-3.jpg", "photo-7-4.jpg"];
    expect(validatePhotos(files.map(photo), [post("kids-family-events-sg", files)]).join()).toMatch(
      /at most/,
    );
  });

  it("fails a post that lists a photo photos.json lacks, or misses one it has", () => {
    expect(validatePhotos([], [post("kids-family-events-sg", ["photo-7-1.jpg"])]).join()).toMatch(
      /not in photos.json/,
    );
    expect(
      validatePhotos([photo("photo-7-1.jpg")], [post("kids-family-events-sg", [])]).join(),
    ).toMatch(/not on its '- Photos:' line/);
  });
});
