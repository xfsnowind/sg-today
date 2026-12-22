import React, { act, useLayoutEffect } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// /, /concerts and /exhibitions are prerendered with NO query and that HTML is
// served for every query (#241). The browser's first render already sees the
// visitor's params, so these readers hand the hydrating render the build's
// empty query and the URL's on the render after.

const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => nav.params }));

import { useRenderSearchParams, useUrlState } from "@/lib/url-state";

afterEach(() => {
  nav.params = new URLSearchParams();
  document.body.innerHTML = "";
});

/** renderToString with no query (the build), then hydrateRoot under `query` (the visit). */
async function buildThenVisit(element: React.ReactElement, query: string) {
  nav.params = new URLSearchParams();
  const container = document.createElement("div");
  container.innerHTML = renderToString(element);
  document.body.appendChild(container);

  nav.params = new URLSearchParams(query);
  const onRecoverableError = vi.fn();
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await act(async () => {
      hydrateRoot(container, element, { onRecoverableError });
    });
  } finally {
    consoleError.mockRestore();
  }
  return { container, onRecoverableError, consoleError };
}

function Filter() {
  return <p data-testid="filter">{useRenderSearchParams().get("filter") ?? "all"}</p>;
}

let setChip: (next: string) => void = () => {};
function Chip() {
  const [chip, set] = useUrlState((params) => params.get("filter") ?? "all");
  setChip = set;
  return <p data-testid="chip">{chip}</p>;
}

describe("useRenderSearchParams", () => {
  it("hydrates query-less HTML under a filtered URL, then renders the URL's value", async () => {
    const r = await buildThenVisit(<Filter />, "filter=free");
    expect(r.onRecoverableError).not.toHaveBeenCalled();
    expect(r.consoleError).not.toHaveBeenCalled();
    expect(r.container.textContent).toBe("free");
  });

  it("reads the URL on the first render of a client-side navigation", () => {
    nav.params = new URLSearchParams("filter=free");
    const seen: string[] = [];
    function Spy() {
      seen.push(useRenderSearchParams().get("filter") ?? "all");
      return null;
    }
    render(<Spy />);
    expect(seen[0]).toBe("free");
  });
});

describe("useUrlState", () => {
  it("hydrates with the build's default, then seeds from the URL", async () => {
    const r = await buildThenVisit(<Chip />, "filter=free");
    expect(r.onRecoverableError).not.toHaveBeenCalled();
    expect(r.consoleError).not.toHaveBeenCalled();
    expect(r.container.textContent).toBe("free");
  });

  it("seeds once: later URL changes do not overwrite the component's own state", async () => {
    nav.params = new URLSearchParams("filter=free");
    const { rerender } = render(<Chip />);
    expect(screen.getByTestId("chip").textContent).toBe("free");

    act(() => setChip("open"));
    nav.params = new URLSearchParams("filter=family");
    rerender(<Chip />);
    expect(screen.getByTestId("chip").textContent).toBe("open");
  });

  it("keeps a write made after hydration commits but before the seed render", async () => {
    // A click on a filter before the page body hydrates is replayed as React
    // hydrates it, so its write lands ahead of the seed render. A layout effect
    // of the hydrating commit writes at the same point.
    let pending = true;
    function ClickedEarly() {
      const [chip, set] = useUrlState((params) => params.get("filter") ?? "all");
      useLayoutEffect(() => {
        if (!pending) return;
        pending = false;
        set("open");
      });
      return <p data-testid="chip">{chip}</p>;
    }
    const r = await buildThenVisit(<ClickedEarly />, "filter=free");
    expect(r.onRecoverableError).not.toHaveBeenCalled();
    expect(r.container.textContent).toBe("open");
  });
});
