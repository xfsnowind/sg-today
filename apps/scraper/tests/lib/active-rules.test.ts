import { describe, it, expect, vi, beforeEach } from "vitest";

const mockFrom = vi.fn();
vi.mock("../../src/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

import { getActiveRuleCount } from "../../src/lib/active-rules.js";

beforeEach(() => {
  mockFrom.mockReset();
});

describe("getActiveRuleCount", () => {
  function mockSelect(data: { source: string }[] | null) {
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ data }),
      }),
    });
  }

  it("counts only is_active=true rules and distinct sources", async () => {
    mockSelect([{ source: "sistic" }, { source: "sistic" }, { source: "nlb" }, { source: "gbtb" }]);

    const result = await getActiveRuleCount();

    expect(result).toEqual({ total: 4, sources: 3 });
    expect(mockFrom).toHaveBeenCalledWith("date_format_rules");
  });

  it("returns 0 / 0 when supabase returns no rows", async () => {
    mockSelect([]);
    const result = await getActiveRuleCount();
    expect(result).toEqual({ total: 0, sources: 0 });
  });

  it("returns 0 / 0 when supabase returns null data (network / RLS issue)", async () => {
    mockSelect(null);
    const result = await getActiveRuleCount();
    expect(result).toEqual({ total: 0, sources: 0 });
  });
});
