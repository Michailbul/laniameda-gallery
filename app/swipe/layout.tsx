import type { Metadata, Viewport } from "next";
import "@/app/tokens.css";
import { OwnerPage } from "@/components/home/owner-page";

export const metadata: Metadata = {
  title: "Swipe · Laniameda",
  description: "Sort the gallery one frame at a time, one thumb.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Swipe", statusBarStyle: "black-translucent" },
};

// One thumb on a phone: the card is the whole screen and nothing zooms but the picture.
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover", themeColor: "#111110",
};

export default function SwipeLayout({ children }: { children: React.ReactNode }) {
  return <OwnerPage>{children}</OwnerPage>;
}
