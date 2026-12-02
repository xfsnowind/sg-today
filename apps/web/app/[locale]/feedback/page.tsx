import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { pageMetadata } from "@/lib/page-metadata";
import { FeedbackForm } from "./feedback-form";

// Prerendered at build time, never per request (Workers Free-plan CPU cap).
// Rules, the next-on-pages patch and the build gate: docs/deployment-and-ops.md
// → "Prerendered pages".
export const dynamic = "force-static";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "feedback" });
  return pageMetadata({
    locale,
    path: "/feedback",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

export default function FeedbackPage() {
  return <FeedbackForm />;
}
