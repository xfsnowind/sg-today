"use client";

import { useEffect } from "react";

function openLinkedAnswer(): HTMLElement | null {
  const target = document.getElementById(window.location.hash.slice(1));
  if (target instanceof HTMLDetailsElement) target.open = true;
  return target;
}

/**
 * Opens the answer that `/faq#takedown` names. It scrolls there too when the page
 * is still at the top: the prerendered body streams in behind the loading state,
 * so on a slow device the browser looks for the anchor before it is laid out and
 * does not always look again (#507).
 */
export function FaqAnchor() {
  useEffect(() => {
    const target = openLinkedAnswer();
    if (window.scrollY === 0) target?.scrollIntoView();
    window.addEventListener("hashchange", openLinkedAnswer);
    return () => window.removeEventListener("hashchange", openLinkedAnswer);
  }, []);
  return null;
}
