import { Suspense } from "react";
import type { Metadata } from "next";

import { RequestFlow, RequestFlowSkeleton } from "@/components/request/request-flow";

export const metadata: Metadata = {
  title: "Request",
};

export default function RequestPage() {
  return (
    <Suspense fallback={<RequestFlowSkeleton />}>
      <RequestFlow />
    </Suspense>
  );
}
