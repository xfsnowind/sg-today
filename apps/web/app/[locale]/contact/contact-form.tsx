"use client";

import { useEffect, useState } from "react";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import type { ApiError } from "@/lib/api-answers";
import {
  ISSUE_CATEGORIES,
  ISSUE_CATEGORY_VALUES,
  isValidIssueCategory,
  type ContactRequest,
} from "./issue-categories";

export function ContactForm() {
  const t = useTranslations("contact.form");
  const tCat = useTranslations("contact.categories");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState<string>(ISSUE_CATEGORIES[0].value);

  // /contact is prerendered, so ?category= (the FAQ takedown link, the footer's
  // press/partnership links) is read here after mount, not on the server. It
  // was a server prop until 2026-12-07, and that alone kept the page on edge
  // SSR, where Next streamed its canonical into <body>. Read in an effect, not
  // the useState initialiser: the prerendered HTML has the default selected,
  // so reading the URL during render would mismatch on hydration.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("category") ?? "";
    if (isValidIssueCategory(fromUrl)) setCategory(fromUrl);
  }, []);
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
        } satisfies ContactRequest),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as Partial<ApiError>;
        throw new Error(data.error ?? "Failed to send");
      }
      setStatus("done");
      trackEvent("contact_submit", { issue_category: category, has_name: !!name.trim() });
    } catch (err) {
      console.error("Failed to send contact message:", err);
      setErrorMsg(t("errorBody"));
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <div className="bg-white rounded-2xl border border-[var(--color-border)] p-10 text-center">
        <div className="text-4xl mb-4">{t("successEmoji")}</div>
        <h2 className="text-xl font-semibold mb-2">{t("successTitle")}</h2>
        <p className="text-[var(--color-text-secondary)] text-sm mb-6">{t("successBody")}</p>
        <Link
          href="/"
          className="inline-block text-sm font-medium text-[var(--color-orange)] hover:underline"
        >
          {t("successBackLink")}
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
            {t("nameLabel")}
          </label>
          <input
            id="contact-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("namePlaceholder")}
            className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
          />
        </div>
        <div>
          <label htmlFor="contact-email" className="block text-sm font-medium mb-1.5">
            {t("emailLabel")} <span className="text-red-500">*</span>
          </label>
          <input
            id="contact-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            placeholder={t("emailPlaceholder")}
            className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
          />
        </div>
      </div>

      <div>
        <label htmlFor="contact-category" className="block text-sm font-medium mb-1.5">
          {t("categoryLabel")}
        </label>
        <select
          id="contact-category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
        >
          {ISSUE_CATEGORY_VALUES.map((val) => (
            <option key={val} value={val}>
              {tCat(val as Parameters<typeof tCat>[0])}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="contact-message" className="block text-sm font-medium mb-1.5">
          {t("messageLabel")} <span className="text-red-500">*</span>
        </label>
        <textarea
          id="contact-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          required
          rows={6}
          placeholder={t("messagePlaceholder")}
          className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent resize-none"
        />
      </div>

      {errorMsg && <p className="text-sm text-red-600">{errorMsg}</p>}

      <button
        type="submit"
        disabled={!isValid || status === "sending"}
        className="w-full bg-[var(--color-orange)] text-white font-semibold rounded-lg py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
      >
        {status === "sending" ? t("submitting") : t("submit")}
      </button>
    </form>
  );
}
