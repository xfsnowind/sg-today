import { describe, it, expect, vi } from "vitest";
import { getImgProps } from "next/dist/shared/lib/get-img-props";
import { imageConfigDefault } from "next/dist/shared/lib/image-config";
import imageLoader from "@/lib/image-loader";
import {
  CARD_IMAGE_QUALITY,
  CARD_IMAGE_SIZES,
  CARD_IMAGE_SIZES_RESPONSIVE,
  CARD_IMAGE_WIDTHS,
} from "@/lib/image-variants";

// next.config fills process.env from the repo-root .env at import time. Keep
// the test hermetic: the config's image block is all that is under test.
vi.mock("@/lib/root-env", () => ({ loadRepoRootEnv: () => [] }));

const { default: nextConfig } = await import("../../next.config");

/**
 * Every distinct (source image, width, quality) the proxy serves is one billed
 * Cloudflare Images "unique transformation" per calendar month (5,000 free).
 *
 * `sizes="220px"` has no `vw` term, so next/image puts EVERY configured width
 * into `srcset` (Next's getWidths returns `allSizes`). With the old config that
 * was 11 candidates (16…750); browsers then picked 256/384/512/640/750 by DPR,
 * and event-card's q=50 vs the other cards' q=55 doubled it again — ~6,100
 * transformations a month for ~1,750 images, over the free tier.
 */
function srcsetWidths(sizes: string): string[] {
  const { props } = getImgProps(
    {
      src: "https://www.sistic.com.sg/sites/default/files/2026-09/a.jpg",
      alt: "",
      fill: true,
      sizes,
      quality: CARD_IMAGE_QUALITY,
      loader: imageLoader,
    },
    {
      defaultLoader: imageLoader,
      imgConf: { ...imageConfigDefault, ...nextConfig.images },
      showAltText: false,
      blurComplete: false,
    },
  );
  return (props.srcSet ?? "").split(", ").map((c) => c.split(" ")[1]);
}

describe("card image variants", () => {
  it("configures exactly the two card widths, 256 and 512", () => {
    const images = nextConfig.images!;
    const all = [...(images.deviceSizes ?? []), ...(images.imageSizes ?? [])].sort((a, b) => a - b);
    expect(all).toEqual([...CARD_IMAGE_WIDTHS]);
    expect([...CARD_IMAGE_WIDTHS]).toEqual([256, 512]);
  });

  // The real browser-facing contract: whatever a card declares in `sizes`,
  // the rendered srcset offers only these candidates. DPR 1 picks 256, DPR 2
  // picks 512, and DPR 3 falls back to the largest (512, ~2.3x on a 220px
  // thumbnail) instead of fetching a 750w variant.
  it.each([CARD_IMAGE_SIZES, CARD_IMAGE_SIZES_RESPONSIVE])(
    "renders a 256w/512w-only srcset for sizes=%j",
    (sizes) => {
      expect(srcsetWidths(sizes)).toEqual(["256w", "512w"]);
    },
  );

  it("asks the proxy for the one shared card quality", () => {
    const { props } = getImgProps(
      {
        src: "https://www.sistic.com.sg/sites/default/files/2026-09/a.jpg",
        alt: "",
        fill: true,
        sizes: CARD_IMAGE_SIZES,
        quality: CARD_IMAGE_QUALITY,
        loader: imageLoader,
      },
      {
        defaultLoader: imageLoader,
        imgConf: { ...imageConfigDefault, ...nextConfig.images },
        showAltText: false,
        blurComplete: false,
      },
    );
    const qualities = new Set(
      (props.srcSet ?? "").split(", ").map((c) => new URL(c.split(" ")[0]).searchParams.get("q")),
    );
    expect([...qualities]).toEqual([String(CARD_IMAGE_QUALITY)]);
  });

  // `images.qualities` is the allow-list Next enforces from v16 on; pinning it
  // to the one card quality means a stray `quality={55}` cannot quietly add a
  // second billed variant per image.
  it("allow-lists only the shared card quality", () => {
    expect(nextConfig.images?.qualities).toEqual([CARD_IMAGE_QUALITY]);
  });

  // Mobile list rows render the thumbnail at 120 CSS px. Declaring 220px there
  // made a DPR-2 phone fetch 512w for a 240px slot.
  it("the responsive sizes value maps a phone slot to 120px", () => {
    expect(CARD_IMAGE_SIZES_RESPONSIVE).toBe("(min-width: 640px) 220px, 120px");
    expect(CARD_IMAGE_SIZES).toBe("220px");
  });
});
