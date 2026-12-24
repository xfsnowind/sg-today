/**
 * A link such as /faq#takedown, which the page hands to rights holders, must end
 * at the open answer (#507).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { FaqAnchor } from "@/components/faq-anchor";

const scrolledTo = vi.fn();

function openFaq(hash: string, scrollY = 0) {
  window.history.replaceState(null, "", `/faq${hash}`);
  Object.defineProperty(window, "scrollY", { value: scrollY, configurable: true });
  render(
    <>
      <h2 id="publishers">For publishers</h2>
      <details id="takedown" />
      <details id="contact-us" />
      <FaqAnchor />
    </>,
  );
}

const isOpen = (id: string) => (document.getElementById(id) as HTMLDetailsElement).open;

describe("FaqAnchor", () => {
  beforeEach(() => {
    scrolledTo.mockClear();
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo(this.id);
    };
  });
  afterEach(() => {
    cleanup();
    window.history.replaceState(null, "", "/");
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });

  it("opens the answer the link names and scrolls to it", () => {
    openFaq("#takedown");
    expect(isOpen("takedown")).toBe(true);
    expect(isOpen("contact-us")).toBe(false);
    expect(scrolledTo.mock.calls).toEqual([["takedown"]]);
  });

  it("scrolls to a section heading", () => {
    openFaq("#publishers");
    expect(scrolledTo.mock.calls).toEqual([["publishers"]]);
  });

  it("does not move a page that is scrolled already", () => {
    openFaq("#takedown", 871);
    expect(isOpen("takedown")).toBe(true);
    expect(scrolledTo).not.toHaveBeenCalled();
  });

  it("opens the next answer when the anchor changes", () => {
    openFaq("#takedown");
    window.history.replaceState(null, "", "/faq#contact-us");
    act(() => void window.dispatchEvent(new HashChangeEvent("hashchange")));
    expect(isOpen("contact-us")).toBe(true);
  });

  it.each(["", "#", "#no-such-answer"])("leaves the page alone for %j", (hash) => {
    openFaq(hash);
    expect(isOpen("takedown")).toBe(false);
    expect(scrolledTo).not.toHaveBeenCalled();
  });
});
