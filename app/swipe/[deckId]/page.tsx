import { redirect } from "next/navigation";

// Old deck links land on the sorter's decks.
export default function SwipeDeckPage() {
  redirect("/swipe");
}
