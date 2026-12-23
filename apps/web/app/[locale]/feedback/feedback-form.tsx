"use client";

import { useState, useRef } from "react";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";
import type { ApiError } from "@/lib/api-answers";
import { MAX_FILE_MB, writeFeedback } from "@/lib/forms/feedback";

const ACCEPTED_TYPES = "image/*,.pdf,.doc,.docx,.txt,.csv";

interface AttachedFile {
  file: File;
  preview: string | null; // data URL for images
}

export function FeedbackForm() {
  const t = useTranslations("feedback");
  const tForm = useTranslations("feedback.form");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<AttachedFile[]>([]);
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  function addFiles(incoming: FileList | null) {
    if (!incoming) return;
    const toAdd: AttachedFile[] = [];
    const tooLarge: string[] = [];
    for (const file of Array.from(incoming)) {
      if (file.size > MAX_FILE_MB * 1024 * 1024) {
        tooLarge.push(file.name);
        continue;
      }
      const preview = file.type.startsWith("image/") ? URL.createObjectURL(file) : null;
      toAdd.push({ file, preview });
    }
    setFiles((prev) => [...prev, ...toAdd]);
    setErrorMsg(
      tooLarge.length === 0
        ? ""
        : tForm("fileTooLarge", {
            name: tooLarge.join(", "),
            count: tooLarge.length,
            maxMb: MAX_FILE_MB,
          }),
    );
  }

  function removeFile(idx: number) {
    setFiles((prev) => {
      const next = [...prev];
      if (next[idx].preview) URL.revokeObjectURL(next[idx].preview!);
      next.splice(idx, 1);
      return next;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !message.trim()) return;

    setStatus("sending");
    setErrorMsg("");

    const fd = writeFeedback({
      name: name.trim(),
      email: email.trim(),
      subject: subject.trim(),
      message: message.trim(),
      files: files.map((af) => af.file),
    });

    try {
      const res = await fetch("/api/feedback", { method: "POST", body: fd });
      if (!res.ok) {
        const data = (await res.json()) as Partial<ApiError>;
        throw new Error(data.error ?? "Send failed");
      }
      setStatus("done");
      trackEvent("feedback_submit", {
        has_subject: !!subject.trim(),
        attachment_count: files.length,
      });
    } catch (err) {
      console.error("Failed to send feedback:", err);
      setErrorMsg(tForm("errorBody"));
      setStatus("error");
    }
  }

  if (status === "done") {
    return (
      <div className="min-h-screen bg-[var(--color-surface)] flex items-center justify-center px-4">
        <div className="bg-white rounded-2xl border border-[var(--color-border)] p-10 max-w-md w-full text-center">
          <div className="text-4xl mb-4">{tForm("successEmoji")}</div>
          <h2 className="text-xl font-semibold mb-2">{tForm("successTitle")}</h2>
          <p className="text-[var(--color-text-secondary)] text-sm mb-6">{tForm("successBody")}</p>
          <Link
            href="/"
            className="inline-block text-sm font-medium text-[var(--color-orange)] hover:underline"
          >
            {tForm("successBackLink")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-surface)] px-4 py-12">
      <div className="max-w-xl mx-auto">
        <div className="mb-8">
          <Link
            href="/"
            className="text-sm text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          >
            {t("backLink")}
          </Link>
          <h1 className="text-2xl font-bold mt-3 mb-1">{t("h1")}</h1>
          <p className="text-[var(--color-text-secondary)] text-sm">{t("intro")}</p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-[var(--color-border)] p-6 flex flex-col gap-5"
        >
          {/* Name + Email */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="feedback-name" className="block text-sm font-medium mb-1.5">
                {tForm("nameLabel")}
              </label>
              <input
                id="feedback-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tForm("namePlaceholder")}
                className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
              />
            </div>
            <div>
              <label htmlFor="feedback-email" className="block text-sm font-medium mb-1.5">
                {tForm("emailLabel")} <span className="text-red-500">*</span>
              </label>
              <input
                id="feedback-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                placeholder={tForm("emailPlaceholder")}
                className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
              />
            </div>
          </div>

          {/* Subject */}
          <div>
            <label htmlFor="feedback-subject" className="block text-sm font-medium mb-1.5">
              {tForm("subjectLabel")}
            </label>
            <input
              id="feedback-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={tForm("subjectPlaceholder")}
              className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent"
            />
          </div>

          {/* Message */}
          <div>
            <label htmlFor="feedback-message" className="block text-sm font-medium mb-1.5">
              {tForm("messageLabel")} <span className="text-red-500">*</span>
            </label>
            <textarea
              id="feedback-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              required
              rows={5}
              placeholder={tForm("messagePlaceholder")}
              className="w-full border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--color-orange)] focus:border-transparent resize-none"
            />
          </div>

          {/* File attachment */}
          <div>
            <label className="block text-sm font-medium mb-1.5">
              {tForm("attachmentsLabel")}{" "}
              <span className="text-[var(--color-text-muted)] font-normal">
                {tForm("attachmentsHint", { maxMb: MAX_FILE_MB })}
              </span>
            </label>

            {/* Drop / click zone */}
            <div
              role="button"
              tabIndex={0}
              className="border-2 border-dashed border-[var(--color-border)] rounded-lg p-4 text-center cursor-pointer hover:border-[var(--color-orange)] transition-colors"
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                addFiles(e.dataTransfer.files);
              }}
            >
              <p className="text-sm text-[var(--color-text-muted)]">{tForm("dropZoneLabel")}</p>
              <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                {tForm("dropZoneHint")}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_TYPES}
                className="hidden"
                onChange={(e) => addFiles(e.target.files)}
              />
            </div>

            {/* File list */}
            {files.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {files.map((af, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm">
                    {af.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={af.preview}
                        alt={af.file.name}
                        className="w-10 h-10 rounded object-cover border border-[var(--color-border)]"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded border border-[var(--color-border)] flex items-center justify-center text-[var(--color-text-muted)] text-xs font-mono">
                        {af.file.name.split(".").pop()?.toUpperCase() ?? "FILE"}
                      </div>
                    )}
                    <span className="flex-1 truncate text-[var(--color-text-secondary)]">
                      {af.file.name}
                    </span>
                    <span className="text-xs text-[var(--color-text-muted)] shrink-0">
                      {(af.file.size / 1024).toFixed(0)} KB
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(i)}
                      className="text-[var(--color-text-muted)] hover:text-red-500 transition-colors cursor-pointer text-lg leading-none"
                    >
                      {tForm("removeFile")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Error */}
          {errorMsg && <p className="text-sm text-red-600">{errorMsg}</p>}

          {/* Submit */}
          <button
            type="submit"
            disabled={status === "sending" || !email.trim() || !message.trim()}
            className="w-full bg-[var(--color-orange)] text-white font-semibold rounded-lg py-2.5 text-sm hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
          >
            {status === "sending" ? tForm("submitting") : tForm("submit")}
          </button>
        </form>
      </div>
    </div>
  );
}
