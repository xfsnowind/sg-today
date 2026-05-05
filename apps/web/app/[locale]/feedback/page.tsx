import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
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
    alternates: {
      canonical: locale === "en" ? "/feedback" : `/${locale}/feedback`,
      languages: {
        en: "/feedback",
        "zh-Hans": "/zh/feedback",
        "x-default": "/feedback",
      },
    },
  };
}

export default function FeedbackPage() {
  return <FeedbackForm />;
}
