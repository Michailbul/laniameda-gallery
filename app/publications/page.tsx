import type { Metadata, Viewport } from "next";
import "@/app/tokens.css";
import { PublicationsPage } from "@/components/publications/publications-page";
import { OwnerPage } from "@/components/home/owner-page";

export const metadata: Metadata = {
  title: "Publications · Laniameda",
  description: "Planned social posts, release approvals, handoffs and what went live.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

// /publications[?pub=<id>]: every planned social post across platforms
// (components/publications/publications-page). ?pub opens one in the panel.
export default function Page() {
  return <OwnerPage><PublicationsPage /></OwnerPage>;
}
