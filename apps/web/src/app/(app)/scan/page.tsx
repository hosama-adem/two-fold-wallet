import { Suspense } from "react";
import type { Metadata } from "next";

import { MerchantPayFlow, MerchantPayFlowSkeleton } from "@/components/merchant/pay-flow";

export const metadata: Metadata = {
  title: "Pay a shop",
};

export default function ScanPage() {
  return (
    <Suspense fallback={<MerchantPayFlowSkeleton />}>
      <MerchantPayFlow />
    </Suspense>
  );
}
