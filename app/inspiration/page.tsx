import { redirect } from "next/navigation";

/** Inspiration is one filter of the one gallery, not a gallery of its own. */
export default function InspirationPage() {
  redirect("/pieces?show=inspirations");
}
