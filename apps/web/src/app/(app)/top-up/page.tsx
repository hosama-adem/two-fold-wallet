import { Suspense } from "react";
import type { Metadata } from "next";

import { FlowSkeleton } from "@/components/money-status/auth-gate";
import { TopUpFlow } from "@/components/topup/topup-flow";

export const metadata: Metadata = {
  title: "Top up",
};

export default function TopUpPage() {
  return (
    <Suspense fallback={<FlowSkeleton label="Loading top-up" />}>
      <TopUpFlow />
    </Suspense>
  );
}
