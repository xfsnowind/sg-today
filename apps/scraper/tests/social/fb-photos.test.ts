import { describe, it, expect } from "vitest";
import { FB_GROUPS } from "../../src/social/fb-groups.js";
import { parseFbPost, type FbPost } from "../../src/social/fb-lint.js";
import { MAX_PHOTOS, validatePhotos, type FbPhoto } from "../../src/social/fb-photos.js";

const g = (slug: string) => FB_GROUPS.find((x) => x.slug === slug)!;
const post = (slug: string, photos: string[]) =>
  parseFbPost(
    `# x\n\n- Group: ${g(slug).url}\n- Image: \`card-x.png\`\n` +
      (photos.length ? `- Photos: ${photos.map((p) => `\`${p}\``).join(", ")}\n` : "") +
      `\n---\n\nHello\n`,
  );
const photo = (file: string): FbPhoto => ({ file, event: "e1", what: "x" });
/** The findings as `[group, message]`. */
const found = (photos: FbPhoto[], posts: FbPost[]) =>
  validatePhotos(photos, posts).map((f) => {
    expect(f.rule).toBe("photos");
    return [f.group, f.message];
  });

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
    const ok = photo("photo-7-1.jpg");
    expect(found([ok, photo("6-1.jpg")], posts)).toEqual([
      [undefined, "6-1.jpg: name must be photo-{n}-{k}.jpg"],
    ]);
    expect(found([ok, ok], posts)).toEqual([[7, "photo-7-1.jpg: duplicate"]]);
    expect(found([ok, photo("photo-9-1.jpg")], posts)).toEqual([
      [9, "photo-9-1.jpg: no post for group 9 this week"],
    ]);
  });

  // The card plus three photos fills Facebook's grid; a fifth image only adds "+1".
  it(`fails more than ${MAX_PHOTOS} photos for one post`, () => {
    const files = ["photo-7-1.jpg", "photo-7-2.jpg", "photo-7-3.jpg", "photo-7-4.jpg"];
    expect(found(files.map(photo), [post("kids-family-events-sg", files)])).toEqual([
      [7, "group 7: 4 photos, at most 3"],
    ]);
  });

  it("fails a post that lists a photo photos.json lacks, or misses one it has", () => {
    expect(found([], [post("kids-family-events-sg", ["photo-7-1.jpg"])])).toEqual([
      [7, "photo-7-1.jpg: listed by post 7 but not in photos.json"],
    ]);
    expect(found([photo("photo-7-1.jpg")], [post("kids-family-events-sg", [])])).toEqual([
      [7, "photo-7-1.jpg: not on its '- Photos:' line (post 7)"],
    ]);
  });
});
