import { describe, it, expect, afterEach, vi } from "vitest";

const ORIGINAL = process.env.NEXT_PUBLIC_IMAGE_PROXY;

async function load() {
  vi.resetModules();
  return (await import("@/lib/image-loader")).default;
}

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
  else process.env.NEXT_PUBLIC_IMAGE_PROXY = ORIGINAL;
});

describe("imageLoader", () => {
  const src = "https://asset.thekallang.com.sg/adobe/assets/urn:aaid:aem:abc/as/asset.png";

  it("routes through the production proxy by default", async () => {
    delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
    const out = (await load())({ src, width: 750, quality: 50 });
    expect(out.startsWith("https://img.sgtoday.sg/?")).toBe(true);
  });

  it("passes url, width, quality and the jpeg output flag", async () => {
    delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
    const params = new URL((await load())({ src, width: 512, quality: 60 })).searchParams;
    expect(params.get("url")).toBe(src);
    expect(params.get("w")).toBe("512");
    expect(params.get("q")).toBe("60");
    // One fixed output format: each distinct output is a separately billed
    // Cloudflare Images transformation (#66). JPEG at q=50 keeps a 512w card
    // at ~30 KiB (the old Photon WebP path was lossless-only, 200+ KiB).
    expect(params.get("output")).toBe("jpeg");
  });

  it("defaults quality to 75 when Next omits it", async () => {
    delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
    const params = new URL((await load())({ src, width: 750 })).searchParams;
    expect(params.get("q")).toBe("75");
  });

  // The override exists so the proxy can be exercised locally at all. The
  // worker is not in CI and does not auto-deploy, so a hardcoded production
  // URL meant a local page always hit the LIVE worker: an ALLOWED_HOSTS fix
  // was unverifiable until after deploy, and every thekallang image 403'd on
  // localhost even with the fix applied in the source file.
  it("honours NEXT_PUBLIC_IMAGE_PROXY so a local worker can be used", async () => {
    process.env.NEXT_PUBLIC_IMAGE_PROXY = "http://localhost:8788";
    const out = (await load())({ src, width: 750, quality: 50 });
    expect(out.startsWith("http://localhost:8788/?")).toBe(true);
    expect(new URL(out).searchParams.get("url")).toBe(src);
  });

  it("tolerates a trailing slash on the override", async () => {
    process.env.NEXT_PUBLIC_IMAGE_PROXY = "http://localhost:8788/";
    const out = (await load())({ src, width: 750, quality: 50 });
    expect(out).not.toContain("//?");
    expect(out.startsWith("http://localhost:8788/?")).toBe(true);
  });

  it("passes through non-http srcs untouched", async () => {
    delete process.env.NEXT_PUBLIC_IMAGE_PROXY;
    const loader = await load();
    expect(loader({ src: "/local.png", width: 750, quality: 50 })).toBe("/local.png");
  });
});
