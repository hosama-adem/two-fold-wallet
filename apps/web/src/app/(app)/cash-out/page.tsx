import { Suspense } from "react";
import type { Metadata } from "next";

import { CashOutFlow } from "@/components/cashout/cashout-flow";
import { FlowSkeleton } from "@/components/money-status/auth-gate";

export const metadata: Metadata = {
  title: "Cash out",
};

export default function CashOutPage() {
  return (
    <Suspense fallback={<FlowSkeleton label="Loading cash-out" />}>
      <CashOutFlow />
    </Suspense>
  );
}
