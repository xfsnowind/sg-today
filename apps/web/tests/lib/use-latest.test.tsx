import { useLayoutEffect } from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { useLatest } from "@/lib/hooks/use-latest";

describe("useLatest", () => {
  it("holds the value on screen as soon as the screen shows it", () => {
    const seen: Array<[shown: string | null, held: string]> = [];
    function Probe({ value }: { value: string }) {
      const latest = useLatest(value);
      // Runs once the DOM has changed and before any event can arrive.
      useLayoutEffect(() => {
        seen.push([document.querySelector("output")!.textContent, latest.current]);
      });
      return <output>{value}</output>;
    }
    const { rerender } = render(<Probe value="sending" />);
    rerender(<Probe value="done" />);
    expect(seen).toEqual([
      ["sending", "sending"],
      ["done", "done"],
    ]);
  });
});
