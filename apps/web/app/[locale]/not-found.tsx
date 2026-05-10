import { Link } from "@/i18n/navigation";
import { getTranslations } from "next-intl/server";

export default async function NotFound() {
  const t = await getTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="text-center">
        <h2 className="text-4xl font-bold mb-2">{t("notFoundHeading")}</h2>
        <p className="text-[var(--color-text-muted)] mb-4">{t("notFoundTitle")}</p>
        <Link href="/" className="text-sm font-medium text-[var(--color-orange)] hover:underline">
          {t("backHome")}
        </Link>
      </div>
    </div>
  );
}
