import { Suspense } from "react";
import type { Metadata } from "next";

import { InboxScreen } from "@/components/request/inbox-screen";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Requests",
};

export default function RequestsPage() {
  return (
    <Suspense fallback={<RequestsFallback />}>
      <InboxScreen />
    </Suspense>
  );
}

function RequestsFallback() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading requests">
      <Skeleton className="h-8 w-36" />
      <Skeleton className="h-11 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}
