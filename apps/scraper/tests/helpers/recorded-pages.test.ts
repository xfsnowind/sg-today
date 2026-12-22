import { describe, expect, it } from "vitest";
import { recordedResponse } from "./recorded-pages.js";

describe("recordedResponse", () => {
  it.each([204, 205, 304])("answers a recorded %i with no body", async (status) => {
    const res = recordedResponse(
      { method: "GET", url: "https://example.com/a", status, file: "001-a.txt" },
      "",
    );

    expect(res.status).toBe(status);
    expect(res.url).toBe("https://example.com/a");
    expect(await res.text()).toBe("");
  });

  it("answers a recorded 200 with its body, content type and final URL", async () => {
    const res = recordedResponse(
      {
        method: "GET",
        url: "https://example.com/a",
        finalUrl: "https://example.com/b",
        status: 200,
        contentType: "application/json",
        file: "001-a.json",
      },
      '{"ok":true}',
    );

    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.url).toBe("https://example.com/b");
    expect(await res.json()).toEqual({ ok: true });
  });
});
