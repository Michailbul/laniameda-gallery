import type { Metadata, Viewport } from "next";
import "@/app/tokens.css";
import { AllStylesPage } from "@/components/styles/all-styles-page";

export const metadata: Metadata = { title: "All Styles · Laniameda", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

// /styles: every named style of every world, one directory
// (components/styles/all-styles-page). Each card opens /w/<world>/styles/<style>.
export default function Page() {
  return <AllStylesPage />;
}
