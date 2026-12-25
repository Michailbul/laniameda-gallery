"use client";

import { Suspense } from "react";
import { InboxGate } from "@/components/inbox/inbox-ui";
import { SettingsPage } from "@/components/settings/settings-page";
import { OwnerPage } from "@/components/home/owner-page";

export default function Settings() {
  return (
    <OwnerPage>
      <InboxGate title="Settings" prompt="Sign in to change settings">
        {(ownerUserId) => <Suspense><SettingsPage ownerUserId={ownerUserId} /></Suspense>}
      </InboxGate>
    </OwnerPage>
  );
}
