import type { Metadata } from "next";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = {
  title: "Feedback",
  description:
    "Send us bug reports, missing events, or suggestions. We reply within 48 hours on weekdays.",
  alternates: { canonical: "/feedback" },
};

export default function FeedbackPage() {
  return <FeedbackForm />;
}
