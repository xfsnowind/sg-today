"use client";

import { useState } from "react";
import { Link } from "@/i18n/navigation";
import { trackEvent } from "@sg-today/analytics";
import { ISSUE_CATEGORIES, isValidIssueCategory } from "./issue-categories";

export interface ContactFormProps {
  initialCategory?: string;
}

export function ContactForm({ initialCategory }: ContactFormProps = {}) {
  const defaultCategory = isValidIssueCategory(initialCategory ?? "")
    ? (initialCategory as string)
    : ISSUE_CATEGORIES[0].value;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState<string>(defaultCategory);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !message.trim()) return;

    setStatus("sending");
    setErrorMsg("");

    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim() || undefined,
          email: email.trim(),
          category,
          message: message.trim(),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Failed to send");
      }
      setStatus("done");
      trackEvent("contact_submit", { issue_category: category, has_name: !!name.trim() });
    } catch (err) {
      console.error("Failed to send contact message:", err);
      setErrorMsg("Something didn’t go through. Try again or email ops@sgtoday.sg.");
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <div className="bg-white rounded-2xl border border-[var(--color-border)] p-10 text-center">
        <div className="text-4xl mb-4">✉️</div>
        <h2 className="text-xl font-semibold mb-2">Thanks — we got it.</h2>
        <p className="text-[var(--color-text-secondary)] text-sm mb-6">
          Every message is read. Takedown and data-source requests get a reply within 48 hours;
          general notes within a week.
        </p>
        <Link
          href="/"
          className="inline-block text-sm font-medium text-[var(--color-orange)] hover:underline"
        >
          ← Back to SG Today
        </Link>
      </div>
    );
  }

  const isValid = email.trim().length > 0 && message.trim().length > 0;

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white rounded-2xl border border-[var(--color-border)] p-6 flex flex-col gap-5"
    >
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="contact-name" className="block text-sm font-medium mb-1.5">
            Name
          </label>
          <input
            id="contact-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Optional"
            className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
          />
        </div>
        <div>
          <label htmlFor="contact-email" className="block text-sm font-medium mb-1.5">
            Email <span className="text-red-500">*</span>
          </label>
          <input
            id="contact-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder="you@example.com"
            className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
          />
        </div>
      </div>

      <div>
        <label htmlFor="contact-category" className="block text-sm font-medium mb-1.5">
          Issue type
        </label>
        <select
          id="contact-category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
        >
          {ISSUE_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="contact-message" className="block text-sm font-medium mb-1.5">
          Message <span className="text-red-500">*</span>
        </label>
        <textarea
          id="contact-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          rows={6}
          placeholder="Describe your issue or request. For takedown requests, please include the URL or event title in question."
          className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent resize-none"
        />
      </div>

      {errorMsg && <p className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={!isValid || status === "sending"}
        className="w-full bg-[var(--color-orange)] text-white font-semibold rounded-lg py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
      >
        {status === "sending" ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
