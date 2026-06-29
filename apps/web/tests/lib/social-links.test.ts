import { describe, expect, it } from "vitest";
import { SOCIAL_LINKS } from "@/lib/social-links";

// Source-of-truth for the icon row in <Nav> + the text row in <Footer> +
// the schema.org Organization.sameAs in <OrganizationJsonLd>. Hand-coded
// here because (a) typos in social handles are user-visible breakage and
// (b) the order is meaningful — Western platforms first, Chinese-language
// last, matching how the icons read in the nav strip.
describe("SOCIAL_LINKS", () => {
  it("lists Instagram → Facebook → 小红书 in that order", () => {
    expect(SOCIAL_LINKS.map((s) => s.label)).toEqual(["Instagram", "Facebook", "小红书"]);
  });

  it("uses the new Instagram handle (sgtodaysg/, not sgtoday.sg)", () => {
    const ig = SOCIAL_LINKS.find((s) => s.label === "Instagram");
    expect(ig?.href).toBe("https://www.instagram.com/sgtodaysg/");
  });

  it("carries the production Facebook page URL", () => {
    const fb = SOCIAL_LINKS.find((s) => s.label === "Facebook");
    expect(fb?.href).toBe("https://www.facebook.com/profile.php?id=61589266501043");
  });

  it("keeps the 小红书 user-profile URL", () => {
    const rn = SOCIAL_LINKS.find((s) => s.label === "小红书");
    expect(rn?.href).toBe("https://www.xiaohongshu.com/user/profile/6990235d000000002101375b");
  });
});
