/**
 * `<ConfirmDialog>` replaces the native `window.confirm()` the three admin
 * rule-list pages used for destructive actions.
 *
 * Why: the native dialog is browser-chrome — it renders "sgtoday.sg says" above
 * the message, cannot be styled, and reads as a phishing prompt rather than part
 * of the app. It also blocks the main thread and cannot show what is about to be
 * deleted, which matters here because the pages delete a learned rule by name.
 *
 * Behaviour worth pinning (the parts that are easy to get wrong and invisible
 * when they break):
 *   - resolves only on explicit confirm; Escape / backdrop / Cancel all decline
 *   - the destructive button is NOT the default focus, so a stray Enter cannot
 *     delete a rule
 *   - focus is trapped and restored, and the dialog is announced as a modal
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ConfirmDialog } from "@/app/admin/confirm-dialog";

const onConfirm = vi.fn();
const onCancel = vi.fn();

function open(props: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  return render(
    <ConfirmDialog
      open
      title="Delete this rule?"
      body="us_date_time_with_offset"
      confirmLabel="Delete"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ConfirmDialog", () => {
  it("renders nothing when closed", () => {
    render(
      <ConfirmDialog
        open={false}
        title="Delete this rule?"
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the title and the subject of the action", () => {
    // Naming the rule is the point: the native confirm could only say
    // "Delete this rule?" with no way to tell WHICH rule.
    open();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Delete this rule?")).toBeInTheDocument();
    expect(screen.getByText("us_date_time_with_offset")).toBeInTheDocument();
  });

  it("confirms only on the confirm button", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("cancels on the Cancel button", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("cancels on Escape", () => {
    open();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps Escape from the browser", () => {
    open();
    expect(fireEvent.keyDown(document.activeElement!, { key: "Escape" })).toBe(false);
  });

  it("Tab goes round its two buttons", () => {
    open();
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Delete" });
    /** Press Tab where focus is. Returns whether the dialog took the key. */
    const pressTab = (shiftKey = false) =>
      !fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey });

    expect(cancel).toHaveFocus();
    expect(pressTab()).toBe(false); // the browser moves on to Delete
    expect(pressTab(true)).toBe(true);
    expect(confirm).toHaveFocus();
    expect(pressTab()).toBe(true);
    expect(cancel).toHaveFocus();

    screen.getByRole("dialog").focus();
    expect(pressTab()).toBe(true);
    expect(cancel).toHaveFocus();

    // Focus is on the page after a press on the backdrop let go in the panel (#556).
    cancel.blur();
    expect(pressTab()).toBe(true);
    expect(cancel).toHaveFocus();
    cancel.blur();
    expect(pressTab(true)).toBe(true);
    expect(confirm).toHaveFocus();
  });

  it("cancels on a backdrop click", () => {
    open();
    fireEvent.click(screen.getByTestId("confirm-backdrop"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("does NOT cancel when the click started inside the panel", () => {
    // A drag that ends on the backdrop must not discard the dialog.
    open();
    fireEvent.click(screen.getByRole("dialog"));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("does not put initial focus on the destructive button", async () => {
    // A stray Enter right after opening must not delete anything.
    open();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Delete" })).not.toHaveFocus();
    });
  });

  it("is announced as a modal dialog with its title", () => {
    open();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toContain("Delete this rule?");
  });

  it("marks the confirm button as the dangerous one for assistive tech", () => {
    open();
    // Colour alone cannot convey destructiveness.
    expect(screen.getByRole("button", { name: "Delete" })).toHaveAttribute(
      "data-variant",
      "danger",
    );
  });

  it("supports a non-destructive variant for ordinary confirmations", () => {
    open({ confirmLabel: "Approve", variant: "default" });
    expect(screen.getByRole("button", { name: "Approve" })).toHaveAttribute(
      "data-variant",
      "default",
    );
  });

  it("restores focus to the element that opened it", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Delete";
    document.body.appendChild(trigger);
    trigger.focus();

    const { unmount } = open();
    unmount();

    await waitFor(() => expect(trigger).toHaveFocus());
    trigger.remove();
  });
});
