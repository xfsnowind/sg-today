import Link from "next/link";

export default function NotFound() {
  return (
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
  );
}
