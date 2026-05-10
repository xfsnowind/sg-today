import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { type Locale, buildAlternates } from "@/i18n/routing";

// Cloudflare Pages / next-on-pages requires Edge Runtime for all non-fully-static routes.
export const runtime = "edge";
import { FeedbackForm } from "./feedback-form";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "feedback" });
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
    alternates: buildAlternates("/feedback"),
  };
}

export default function FeedbackPage() {
  return <FeedbackForm />;
}
