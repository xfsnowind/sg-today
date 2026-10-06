import { describe, it, expect } from "vitest";
import en from "../../messages/en.json";
import zh from "../../messages/zh.json";

// The Cloudflare Web Analytics RUM beacon is auto-injected at the edge (EU
// excluded) and ran for months while /privacy claimed "anonymised GA4 only".
// Every analytics tool the site loads must be named on the privacy page.
describe("privacy copy discloses every analytics tool", () => {
  it.each([
    ["en", en],
    ["zh", zh],
  ])("%s names Cloudflare Web Analytics", (_locale, messages) => {
    expect(messages.privacy.collectCfPara).toContain("Cloudflare Web Analytics");
  });

  it.each([
    ["en", en],
    ["zh", zh],
  ])("%s meta description no longer claims GA4 is the only tool", (_locale, messages) => {
    expect(messages.privacy.metaDescription).not.toMatch(/GA4 only|仅使用匿名 GA4/);
  });

  it("en states it is cookieless and not loaded in the EU", () => {
    expect(en.privacy.collectCfPara).toMatch(/doesn't set cookies/);
    expect(en.privacy.collectCfPara).toMatch(/European Union/);
  });

  it("zh states it is cookieless and not loaded in the EU", () => {
    expect(zh.privacy.collectCfPara).toMatch(/不设置 Cookie/);
    expect(zh.privacy.collectCfPara).toMatch(/欧盟/);
  });
});

// The footer's NewName.ai badge is an <img> hot-linked from newname.ai on every
// page (served no-store), so each visit hands newname.ai the visitor's IP and
// the page address. That third-party request must be named on /privacy.
describe("privacy copy discloses the NewName.ai footer badge", () => {
  it("en names NewName.ai and what the image request reveals", () => {
    expect(en.privacy.collectBadgePara).toContain("NewName.ai");
    expect(en.privacy.collectBadgePara).toMatch(/IP address/);
  });

  it("zh names NewName.ai and what the image request reveals", () => {
    expect(zh.privacy.collectBadgePara).toContain("NewName.ai");
    expect(zh.privacy.collectBadgePara).toMatch(/IP 地址/);
  });
});
