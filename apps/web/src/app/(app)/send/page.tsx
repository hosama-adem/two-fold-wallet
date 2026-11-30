import { Suspense } from "react";
import type { Metadata } from "next";

import { SendFlow, SendFlowSkeleton } from "@/components/send/send-flow";

export const metadata: Metadata = {
  title: "Send",
};

export default function SendPage() {
  return (
    <Suspense fallback={<SendFlowSkeleton />}>
      <SendFlow />
    </Suspense>
  );
}
