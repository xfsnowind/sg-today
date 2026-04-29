"use client";

import { useState, useEffect } from "react";

export function ScrollToTop() {
  const [scrolledFar, setScrolledFar] = useState(false);
  const [footerInView, setFooterInView] = useState(false);

  // Show after scrolling past ~500px.
  useEffect(() => {
    function onScroll() {
      setScrolledFar(window.scrollY > 500);
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Hide when the footer is on screen so the FAB never covers footer links.
  // Use an IntersectionObserver against the page <footer> element with a
  // negative bottom rootMargin so the button starts fading out a little
  // before the footer's top edge actually crosses the viewport bottom.
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const footer = document.querySelector("footer");
    if (!footer) return;
    const observer = new IntersectionObserver(([entry]) => setFooterInView(entry.isIntersecting), {
      rootMargin: "0px 0px -40px 0px",
    });
    observer.observe(footer);
    return () => observer.disconnect();
  }, []);

  const show = scrolledFar && !footerInView;

  return (
    <button
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className={`fixed bottom-6 right-6 z-50 p-3 rounded-full bg-[var(--color-orange)] text-white shadow-lg shadow-[var(--color-orange)]/25 hover:shadow-xl hover:scale-105 active:scale-95 transition-all duration-300 cursor-pointer ${
        show ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4 pointer-events-none"
      }`}
      aria-label="Scroll to top"
    >
      <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
        <path
          fillRule="evenodd"
          d="M14.707 12.707a1 1 0 01-1.414 0L10 9.414l-3.293 3.293a1 1 0 01-1.414-1.414l4-4a1 1 0 011.414 0l4 4a1 1 0 010 1.414z"
          clipRule="evenodd"
        />
      </svg>
    </button>
  );
}
