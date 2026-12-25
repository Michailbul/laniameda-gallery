import type { Metadata } from "next";
import { GalleryRoot } from "@/components/gallery/gallery-root";

export const metadata: Metadata = { title: "All pieces · Laniameda", robots: { index: false, follow: false } };

// Every piece in one grid, without the walls of worlds above it.
export default function Page() {
  return <GalleryRoot />;
}
