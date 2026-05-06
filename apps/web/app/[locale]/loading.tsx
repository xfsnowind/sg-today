import { getTranslations } from "next-intl/server";

// Don't read `params` here: Next.js may render this Suspense fallback before
// the [locale] segment has resolved its async params, in which case
// destructuring `params` throws "Cannot destructure property 'locale' of
// '(intermediate value)' as it is undefined." next-intl's getTranslations
// resolves the request locale on its own from the same context the page
// uses, so the fallback follows the active locale without an explicit hint.
export default async function Loading() {
  const t = await getTranslations("common");
  return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-[var(--color-text-muted)] text-lg">{t("loadingEvents")}</p>
    </div>
  );
}
