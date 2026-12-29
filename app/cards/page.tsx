import type { Metadata } from "next";
import { SparkCardsPage } from "@/components/cards/spark-cards";

export const metadata: Metadata = { robots: { index: false, follow: false } };

// Michael's own notes as cards. Owner only: this page ships no words, only the
// sign-in; the cards come from Convex with his signed token.
export default function Page() {
  return <SparkCardsPage />;
}
