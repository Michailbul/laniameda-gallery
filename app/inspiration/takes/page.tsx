"use client";

import { InboxGate } from "@/components/inbox/inbox-ui";
import { InspirationLibrary } from "@/components/inspiration/inspiration-library";

/** /inspiration/takes: references with the project takes made from them. */
export default function InspirationTakesPage() {
  return <InboxGate title="Reference takes" prompt="Sign in to see your references">{(ownerUserId) => <InspirationLibrary ownerUserId={ownerUserId} />}</InboxGate>;
}
