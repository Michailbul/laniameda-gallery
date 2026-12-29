import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";

const sans = Inter({ subsets: ["latin", "cyrillic"], variable: "--font-spark-sans", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin", "cyrillic"], variable: "--font-spark-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Spark Cards · Laniameda",
  description: "Lines, stories and lyrics to flip through.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0A0805" };

export default function CardsLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${sans.variable} ${mono.variable}`}>{children}</div>;
}
