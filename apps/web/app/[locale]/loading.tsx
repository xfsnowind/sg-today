import { getTranslations } from "next-intl/server";

export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-[var(--color-text-muted)] text-lg">{t("loadingEvents")}</p>
    </div>
  );
}
