import Link from "next/link";

// Top-level 404 — handles paths that the next-intl middleware can't route
// under [locale]/ (e.g. matcher-excluded segments). Root layout is a
// passthrough, so this page renders its own <html>/<body> shell.
export default function NotFound() {
  return (
    <html lang="en">
      <body>
        <main
          style={{
            padding: 32,
            fontFamily: "system-ui, sans-serif",
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <h1>Page not found</h1>
          <p>This page doesn&apos;t exist or has moved.</p>
          <Link href="/">&#8592; Back to home</Link>
        </main>
      </body>
    </html>
  );
}
