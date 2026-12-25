"use client";

import { useRef, useCallback, useState, useEffect, useLayoutEffect } from "react";
import { useTranslations } from "next-intl";
import { useRouter, usePathname } from "next/navigation";
import { trackEvent } from "@sg-today/analytics";
import { isSmViewport } from "@/lib/breakpoints";
import { useHydrated, useRenderSearchParams } from "@/lib/url-state";

interface SearchBarProps {
  // The page renders this box itself instead of the [locale] layout, so a
  // search that leaves the page unmounts it.
  leavesWithPage?: boolean;
}

/**
 * Routes whose own client reads `?search=` and filters in place, so a search
 * there must NOT navigate to the home page. Keep in sync with the pages that
 * actually consume the param.
 */
const SELF_FILTERING_ROUTES = ["exhibitions", "concerts"] as const;

/** A box somebody is typing in, as its page goes away. */
interface TypingInProgress {
  /** The search that took the visitor off the page. */
  search: string;
  value: string;
  caret: [start: number | null, end: number | null];
  inMobilePanel: boolean;
}

/**
 * Left by a box whose own search unmounts it, for the box on the page it opens.
 * The nav of the [locale] layout stays mounted across pages, but the 404 page
 * for an unknown path brings its own (<NotFoundPage>), so a pause while typing
 * there took the box away under the visitor's hands (#494).
 */
let typingInProgress: TypingInProgress | null = null;

export function SearchBar({ leavesWithPage = false }: SearchBarProps) {
  const t = useTranslations("search");
  const router = useRouter();
  const pathname = usePathname();
  const live = useHydrated();
  const urlSearch = useRenderSearchParams().get("search") ?? "";
  const [value, setValue] = useState(urlSearch);
  // Tracks whether the next URL change was caused by SearchBar itself
  // (vs back/forward / external link). Without this, the URL → value
  // sync below clobbers each keystroke mid-debounce, since
  // `applyRouteSearch` bumps the router which re-renders SearchBar with
  // the lagging `urlSearch` while the user is still typing.
  const lastEmittedRef = useRef<string | null>(urlSearch);
  // The search that is about to unmount this box (`leavesWithPage`), once there is one.
  const leavingForRef = useRef<string | null>(null);
  // IME composition guard — Chinese / Japanese / Korean input methods
  // fire onChange for every intermediate keystroke (pinyin syllable, etc).
  // We mark the input as composing between onCompositionStart and
  // onCompositionEnd; debounced emit only fires when not composing so
  // we don't ship "搜" when the user is on the way to "搜索".
  const composingRef = useRef(false);

  // Keep local input value in sync with URL — covers back/forward
  // navigation from /?search=foo to / and similar.
  // Skip the sync when the URL change matches our own last emit (i.e.
  // the user is the source of truth right now).
  useEffect(() => {
    if (!live) return; // `urlSearch` is still the build's
    if (lastEmittedRef.current === urlSearch) return;
    lastEmittedRef.current = urlSearch;
    setValue(urlSearch);
  }, [live, urlSearch]);

  // Pages that own client-side search filter IN PLACE (?search=
  // on the same path) instead of bouncing to the home page. Every other page
  // routes to the locale-aware home page (the only other results surface) —
  // keeping the /zh prefix, which the old hardcoded `/` target silently
  // dropped. Other params are preserved.
  //
  // ADD a route here when its client reads `?search=` and filters on it.
  // /concerts was built that way (`concerts-client.tsx` reads the param) but
  // was missing from this list, so searching there navigated away from the
  // page AND discarded any active ?filter=.
  const applyRouteSearch = useCallback(
    (next: string) => {
      lastEmittedRef.current = next;
      // Build from the LIVE URL, not the useSearchParams snapshot: the
      // snapshot lags params another writer (home category tabs / date
      // pills) just committed, and rebuilding from it would erase them.
      const params = new URLSearchParams(window.location.search);
      if (next) params.set("search", next);
      else params.delete("search");
      const qs = params.toString();
      // next/navigation's usePathname includes the locale prefix.
      const localeHome = pathname === "/zh" || pathname.startsWith("/zh/") ? "/zh" : "/";
      const filtersInPlace = SELF_FILTERING_ROUTES.some((r) =>
        new RegExp(`^(?:/zh)?/${r}/?$`).test(pathname),
      );
      const base = filtersInPlace ? pathname.replace(/\/+$/, "") : localeHome;
      const target = base === "/" ? `/${qs ? `?${qs}` : ""}` : `${base}${qs ? `?${qs}` : ""}`;
      if (pathname.replace(/\/+$/, "") === base || pathname === base) {
        // Same-path, querystring-only update → shallow native replaceState.
        // Synchronous, no RSC round trip, and immune to the overlapping
        // router-transition race (two in-flight router.replace() calls
        // commit in nondeterministic order on next >=15.5.21, so a pending
        // search emit could wipe a category the user just picked).
        // useSearchParams/usePathname track native history calls since 14.1.
        window.history.replaceState(null, "", target);
      } else {
        if (leavesWithPage) {
          // Unmounting the box would break the composition off. Its end arms
          // the search again.
          if (composingRef.current) return;
          leavingForRef.current = next;
        }
        router.replace(target, { scroll: false });
      }
    },
    [router, pathname, leavesWithPage],
  );

  const [isFocused, setIsFocused] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const mobileInputRef = useRef<HTMLInputElement>(null);

  const searchAfterPause = useCallback(
    (next: string) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        const trimmed = next.trim();
        if (trimmed) trackEvent("search", { search_term: trimmed });
        applyRouteSearch(trimmed);
      }, 300);
    },
    [applyRouteSearch],
  );

  // Take over from the box this visitor was typing in, if there was one.
  const [resumed, setResumed] = useState<TypingInProgress | null>(null);
  useLayoutEffect(() => {
    const typing = typingInProgress;
    typingInProgress = null;
    if (!typing || typing.search !== urlSearch) return;
    setValue(typing.value);
    setIsExpanded(typing.inMobilePanel);
    setResumed(typing);
    if (typing.value.trim() !== typing.search) searchAfterPause(typing.value);
    // Mount only: a box that is already there has nothing to take over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Take over what was typed into the HTML before React ran (#880). It is still in
  // the input now, and the next render would put `value` in its place. It wins over
  // the address: this box never showed what that asks for.
  useLayoutEffect(() => {
    const typed = inputRef.current?.value;
    if (live || !typed) return;
    const searched = new URLSearchParams(window.location.search).get("search") ?? "";
    lastEmittedRef.current = searched;
    setValue(typed);
    if (typed.trim() !== searched) searchAfterPause(typed);
    // Mount only: later letters come through `handleChange`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!resumed) return;
    const input = resumed.inMobilePanel ? mobileInputRef.current : inputRef.current;
    input?.focus({ preventScroll: true });
    input?.setSelectionRange(...resumed.caret);
  }, [resumed]);

  // And leave it to the next one. A layout effect, because it is cleaned up
  // while the input is still in the page, before the next box's effects run.
  useLayoutEffect(
    () => () => {
      const input = [inputRef.current, mobileInputRef.current].find(
        (el) => el !== null && el === document.activeElement,
      );
      if (leavingForRef.current === null || !input) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      typingInProgress = {
        search: leavingForRef.current,
        value: input.value,
        caret: [input.selectionStart, input.selectionEnd],
        inMobilePanel: input === mobileInputRef.current,
      };
    },
    [],
  );

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);
  const handleCompositionEnd = useCallback(
    (e: React.CompositionEvent<HTMLInputElement>) => {
      composingRef.current = false;
      // Treat the final composed value as the canonical input — re-arm the
      // debounce so it's emitted just like a regular keystroke.
      const next = (e.target as HTMLInputElement).value;
      setValue(next);
      searchAfterPause(next);
    },
    [searchAfterPause],
  );

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = e.target.value;
      setValue(next);
      if (composingRef.current) return;
      searchAfterPause(next);
    },
    [searchAfterPause],
  );

  const clearSearch = useCallback(() => {
    trackEvent("search_clear", { had_value: value.length > 0 });
    setValue("");
    applyRouteSearch("");
    inputRef.current?.focus();
    mobileInputRef.current?.focus();
  }, [applyRouteSearch, value]);

  // "/" keyboard shortcut to focus search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        !["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement).tagName)
      ) {
        e.preventDefault();
        const isDesktop = isSmViewport();
        trackEvent("search_shortcut", { device: isDesktop ? "desktop" : "mobile" });
        // On mobile, expand first
        if (!isDesktop) {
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
          applyRouteSearch("");
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExpanded, value, applyRouteSearch]);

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
          onCompositionStart={handleCompositionStart}
          onCompositionEnd={handleCompositionEnd}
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
              if (!value) applyRouteSearch("");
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
                onCompositionStart={handleCompositionStart}
                onCompositionEnd={handleCompositionEnd}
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
                if (!value) applyRouteSearch("");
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
