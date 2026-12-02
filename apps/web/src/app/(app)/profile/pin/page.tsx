import type { Metadata } from "next";
import { Suspense } from "react";

import { PinChange } from "@/components/profile/pin-change";
import { FlowSkeleton } from "@/components/money-status/auth-gate";

export const metadata: Metadata = { title: "Change your PIN" };

export default function ChangePinPage() {
  return (
    <Suspense fallback={<FlowSkeleton label="Loading PIN" />}>
      <PinChange />
    </Suspense>
  );
}
