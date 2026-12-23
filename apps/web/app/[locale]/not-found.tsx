import { NotFoundBody } from "@/components/not-found-body";

// The boundary notFound() renders inside the [locale] segment (an unknown
// cell, /events/bogus). It sits under that layout, so its
// NextIntlClientProvider already names the locale for <NotFoundBody> — which
// is the whole page here, the layout brings the chrome. A path that matches no
// route gets app/not-found.tsx instead, outside this layout.
export default function NotFound() {
  return <NotFoundBody />;
}
