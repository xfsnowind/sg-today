/**
 * The contracts that the report and the feedback form share with their routes.
 * What the routes answer, field by field, is in tests/api-answers.test.ts.
 */
import { describe, expect, it } from "vitest";
import en from "@/messages/en.json";
import zh from "@/messages/zh.json";
import { readFeedback, writeFeedback } from "@/lib/forms/feedback";
import {
  parseReportPayload,
  REPORT_ISSUES,
  reportIssueLabel,
  type ReportPayload,
} from "@/lib/forms/report-issues";

describe("report issues", () => {
  it.each(REPORT_ISSUES)("$id has a form text in both languages and a mail label", (issue) => {
    expect(en.report[issue.labelKey]).toBeTruthy();
    expect(zh.report[issue.labelKey]).toBeTruthy();
    expect(reportIssueLabel(issue.id)).toBe(issue.label);
  });

  it("an id the form does not offer is its own label", () => {
    expect(reportIssueLabel("too_loud")).toBe("too_loud");
  });
});

describe("parseReportPayload", () => {
  const payload: ReportPayload = {
    event_id: "ev-1",
    event_title: "Jazz",
    event_source: "sistic",
    event_source_url: null,
    event_start_time: "2026-12-26T12:00:00Z",
    event_end_time: null,
    event_venue: null,
    issues: ["wrong_date"],
    details: null,
  };

  it("hands on what the form sends", () => {
    expect(parseReportPayload(payload)).toEqual({ ok: true, payload });
  });

  it("refuses a missing field and a long one, each with its text", () => {
    expect(parseReportPayload({ ...payload, issues: [] })).toEqual({
      ok: false,
      error: "Missing required fields",
    });
    expect(parseReportPayload({ ...payload, event_title: "x".repeat(501) })).toEqual({
      ok: false,
      error: "Field too long",
    });
  });
});

describe("feedback", () => {
  it("the route reads what the form wrote, trimmed", () => {
    const files = [new File(["one"], "a.txt"), new File(["two"], "b.txt")];
    const form = writeFeedback({
      name: " Ann ",
      email: "a@b.co",
      subject: "Broken link",
      message: "Hi",
      files,
    });

    expect(readFeedback(form)).toEqual({
      name: "Ann",
      email: "a@b.co",
      subject: "Broken link",
      message: "Hi",
      files,
    });
  });

  it("a field that is not there reads as empty", () => {
    expect(readFeedback(new FormData())).toEqual({
      name: "",
      email: "",
      subject: "",
      message: "",
      files: [],
    });
  });
});
