/**
 * `<Pager>` is the shared pagination control for the admin list pages.
 *
 * Extracted once three pages needed it (`/admin/category-keywords`,
 * `/admin/rules`, `/admin/review`) so the disabled-edge and clamping rules live
 * in ONE place. Those rules are the easy things to get subtly wrong per-page:
 * a live "Prev" on page 1 walks to a negative index, and a stale page index
 * after a filter change renders an empty list that reads as "no results".
 *
 * It is presentational — it owns no page state. Both the index and the total are
 * passed in, because two of the three callers paginate a client-side array and
 * the third paginates server-side via `.range()`, and the control must not care
 * which.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Pager } from "@/app/admin/pager";

const onPageChange = vi.fn();

beforeEach(() => vi.clearAllMocks());

function show(props: Partial<React.ComponentProps<typeof Pager>> = {}) {
  return render(
    <Pager
      page={0}
      pageCount={5}
      totalRows={250}
      pageSize={50}
      onPageChange={onPageChange}
      {...props}
    />,
  );
}

describe("Pager", () => {
  it("reports the page position and the absolute row range", () => {
    // The row range, not just "page 1 of 5", is what conveys how much is out of
    // view.
    show({ page: 1 });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/page\s*2\s*of\s*5/i);
    expect(text).toMatch(/51.*100.*250/);
  });

  it("disables both backward controls on the first page", () => {
    show({ page: 0 });
    expect(screen.getByRole("button", { name: /first page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /previous page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /next page/i })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: /last page/i })).not.toBeDisabled();
  });

  it("disables both forward controls on the last page", () => {
    show({ page: 4 });
    expect(screen.getByRole("button", { name: /next page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /last page/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /previous page/i })).not.toBeDisabled();
  });

  it("moves one page at a time and jumps to the ends", () => {
    show({ page: 2 });
    fireEvent.click(screen.getByRole("button", { name: /previous page/i }));
    expect(onPageChange).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(onPageChange).toHaveBeenLastCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: /first page/i }));
    expect(onPageChange).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole("button", { name: /last page/i }));
    expect(onPageChange).toHaveBeenLastCalledWith(4);
  });

  it("renders nothing when everything fits on one page", () => {
    // Chrome that can only be in one state is noise.
    const { container } = show({ pageCount: 1, totalRows: 12 });
    expect(container).toBeEmptyDOMElement();
  });

  it("clamps the final page's range to the real total", () => {
    // 250 rows at 50/page ends exactly on 250; 237 must read 201–237, not 201–250.
    show({ page: 4, pageCount: 5, totalRows: 237 });
    expect(document.body.textContent ?? "").toMatch(/201.*237.*237/);
  });

  it("says so when the list is showing a filtered subset", () => {
    // Without this, "12 of 12" on a filtered view is indistinguishable from a
    // table that only has 12 rows.
    show({ pageCount: 1, totalRows: 12, unfilteredTotal: 250 });
    expect(document.body.textContent ?? "").toMatch(/filtered/i);
  });

  it("reports zero rows without producing a 1–0 range", () => {
    show({ page: 0, pageCount: 1, totalRows: 0, unfilteredTotal: 250 });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/0/);
    expect(text).not.toMatch(/1\s*[–-]\s*0/);
  });

  it("is labelled as a navigation region", () => {
    show({ page: 1 });
    expect(screen.getByRole("navigation", { name: /pagination/i })).toBeInTheDocument();
  });
});
