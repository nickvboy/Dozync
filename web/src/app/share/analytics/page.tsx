import type { Metadata } from "next";
import { SharedAnalyticsPage } from "@/components/analytics/shared-analytics-page";

export const metadata: Metadata = {
  title: "Shared Medication Analytics | Dozync",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};
export default function Page() {
  return <SharedAnalyticsPage />;
}