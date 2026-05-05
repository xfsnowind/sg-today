"use client";

import { useRef, useCallback, useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import { trackEvent } from "@sg-today/analytics";

interface SearchBarProps {
  onSearch?: (query: string) => void;
  initialValue?: string;
}

export function SearchBar({ onSearch, initialValue = "" }: SearchBarProps) {
  const t = useTranslations("search");
  const [value, setValue] = useState(initialValue);
  const [isFocused, setIsFocused] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      setValue(next);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const trimmed = next.trim();
        if (trimmed) trackEvent("search", { search_term: trimmed });
        onSearch?.(trimmed);
      }, 300);
    },
    [onSearch],
  );

  const clearSearch = useCallback(() => {
    trackEvent("search_clear", { had_value: value.length > 0 });
    setValue("");
    onSearch?.("");
    inputRef.current?.focus();
    mobileInputRef.current?.focus();
  }, [onSearch, value]);

  // "/" keyboard shortcut to focus search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault();
        trackEvent("search_shortcut", { device: window.innerWidth < 640 ? "mobile" : "desktop" });
        // On mobile, expand first
        if (window.innerWidth < 640) {
          setIsExpanded(true);
          requestAnimationFrame(() => mobileInputRef.current?.focus());
        } else {
          inputRef.current?.focus();
        }
      }
      // Escape to close mobile search
      if (e.key === "Escape" && isExpanded) {
        setIsExpanded(false);
        if (!value) {
          onSearch?.("");
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExpanded, value, onSearch]);

  // Focus mobile input when expanded
  useEffect(() => {
    if (isExpanded) {
      requestAnimationFrame(() => mobileInputRef.current?.focus());
    }
  }, [isExpanded]);

  const hasValue = value.length > 0;

  return (
    <>
      {/* ── Desktop search bar ── */}
      <div
        className={`
          hidden sm:flex items-center gap-2.5
          rounded-xl px-3.5 py-2
          flex-1 max-w-xs
          transition-all duration-200 ease-out
          ${
            isFocused
              ? "bg-white shadow-[0_0_0_1.5px_var(--color-orange),0_4px_16px_-2px_rgba(255,107,53,0.12)] scale-[1.01]"
              : hasValue
                ? "bg-white shadow-[0_0_0_1px_var(--color-border),0_1px_3px_rgba(0,0,0,0.04)]"
                : "bg-[var(--color-surface)] hover:bg-[#efeff1] hover:shadow-[0_1px_3px_rgba(0,0,0,0.04)]"
          }
        `}
      >
        {/* Search icon */}
        <svg
          className={`w-[15px] h-[15px] shrink-0 transition-colors duration-200 ${
            isFocused ? "text-[var(--color-orange)]" : "text-[var(--color-text-muted)]"
          }`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2.2}
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <circle cx="10.5" cy="10.5" r="7" />
          <path strokeLinecap="round" d="m20 20-4.5-4.5" />
        </svg>

        {/* Input */}
        <input
          ref={inputRef}
          type="search"
          aria-label={t("ariaLabel")}
          value={value}
          onChange={handleChange}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          placeholder={t("placeholder")}
          className="bg-transparent outline-none text-[13px] font-[family-name:var(--font-body)] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] w-full min-w-0 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden focus-visible:outline-none"
        />

        {/* Clear button or keyboard hint */}
        {hasValue ? (
          <button
            type="button"
            onClick={clearSearch}
            className="shrink-0 p-0.5 rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)] transition-colors"
            aria-label={t("clearAriaLabel")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path strokeLinecap="round" d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
            </svg>
          </button>
        ) : !isFocused ? (
          <kbd className="shrink-0 text-[10px] font-[family-name:var(--font-body)] font-medium text-[var(--color-text-muted)] bg-white border border-[var(--color-border)] rounded px-1.5 py-0.5 leading-none shadow-[0_1px_0_rgba(0,0,0,0.06)]">
            /
          </kbd>
        ) : null}
      </div>

      {/* ── Mobile search trigger ── */}
      <button
        type="button"
        onClick={() => setIsExpanded(true)}
        className={`sm:hidden shrink-0 p-2 rounded-lg transition-colors ${
          hasValue
            ? "text-[var(--color-orange)] bg-[var(--color-surface-warm)]"
            : "text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)] hover:bg-[var(--color-surface)]"
        }`}
        aria-label={t("openAriaLabel")}
      >
        <svg
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          viewBox="0 0 24 24"
        >
          <circle cx="10.5" cy="10.5" r="7" />
          <path strokeLinecap="round" d="m20 20-4.5-4.5" />
        </svg>
      </button>

      {/* ── Mobile expanded overlay ── */}
      {isExpanded && (
        <div className="sm:hidden fixed inset-0 z-[100] animate-in fade-in duration-150">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/20 backdrop-blur-sm"
            onClick={() => {
              setIsExpanded(false);
              if (!value) onSearch?.("");
            }}
          />

          {/* Search panel */}
          <div className="relative bg-white px-4 pt-3 pb-4 shadow-[0_8px_32px_rgba(0,0,0,0.08)] animate-in slide-in-from-top-2 duration-200">
            <div className="flex items-center gap-2.5 bg-[var(--color-surface)] rounded-xl px-3.5 py-2.5 ring-1.5 ring-[var(--color-orange)]">
              <svg
                className="w-[15px] h-[15px] shrink-0 text-[var(--color-orange)]"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle cx="10.5" cy="10.5" r="7" />
                <path strokeLinecap="round" d="m20 20-4.5-4.5" />
              </svg>

              <input
                ref={mobileInputRef}
                type="search"
                aria-label={t("ariaLabel")}
                value={value}
                onChange={handleChange}
                placeholder={t("placeholder")}
                className="bg-transparent outline-none text-[15px] font-[family-name:var(--font-body)] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] w-full [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden focus-visible:outline-none"
              />

              {hasValue ? (
                <button
                  type="button"
                  onClick={clearSearch}
                  className="shrink-0 p-1 rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text-secondary)]"
                  aria-label={t("clearAriaLabel")}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 14 14"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                  >
                    <path strokeLinecap="round" d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
                  </svg>
                </button>
              ) : null}
            </div>

            {/* Close hint */}
            <button
              type="button"
              onClick={() => {
                setIsExpanded(false);
                if (!value) onSearch?.("");
              }}
              className="mt-2.5 w-full text-center text-xs text-[var(--color-text-muted)] font-[family-name:var(--font-body)] py-1"
            >
              {t("tapOutsideToClose")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
