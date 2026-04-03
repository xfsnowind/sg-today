import type { Metadata } from "next";
import { GA4Script } from "@/components/ga4-script";
import "./globals.css";

export const metadata: Metadata = {
  title: "SG Today — What's Happening in Singapore",
  description: "Discover events happening today across Singapore",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const ga4Id = process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID;
  return (
    <html lang="en">
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=DM+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-[family-name:var(--font-body)] bg-white text-[var(--color-text-primary)]">
        {children}
        {ga4Id && <GA4Script measurementId={ga4Id} />}
      </body>
    </html>
  );
}
