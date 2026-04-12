import { GoogleAnalytics } from "@next/third-parties/google";

export function GA4Script({ measurementId }: { measurementId: string }) {
  return <GoogleAnalytics gaId={measurementId} />;
}
