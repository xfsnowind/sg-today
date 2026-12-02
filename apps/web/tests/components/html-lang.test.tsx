import { describe, it, expect, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { HtmlLang } from "@/components/html-lang";

// The root layout renders <html lang="en"> for every route: it has to stay
// sync (an async root layout moved /_not-found onto the Node runtime, which
// next-on-pages refuses), so it cannot know the locale. The [locale] layout
// marks its content with a lang wrapper for the server HTML and mounts
// <HtmlLang> so the document element follows the locale after hydration —
// including a client-side switch between / and /zh, which keeps the root
// layout mounted.

describe("<HtmlLang>", () => {
  afterEach(() => {
    document.documentElement.lang = "en";
  });

  it("sets the document language on mount", () => {
    render(<HtmlLang lang="zh-Hans-SG" />);
    expect(document.documentElement.lang).toBe("zh-Hans-SG");
  });

  it("follows a locale switch", () => {
    const { rerender } = render(<HtmlLang lang="zh-Hans-SG" />);
    rerender(<HtmlLang lang="en-SG" />);
    expect(document.documentElement.lang).toBe("en-SG");
  });

  it("renders nothing", () => {
    const { container } = render(<HtmlLang lang="zh-Hans-SG" />);
    expect(container).toBeEmptyDOMElement();
  });
});
