export default function Home() {
  return (
    <main className="max-w-[1280px] mx-auto px-8 py-8">
      <h1 className="font-[family-name:var(--font-display)] text-5xl font-black tracking-tight">
        What&apos;s on <span className="text-[var(--color-orange)]">today</span>
      </h1>
      <p className="text-[var(--color-text-secondary)] mt-2">
        Events happening across Singapore
      </p>
    </main>
  );
}
