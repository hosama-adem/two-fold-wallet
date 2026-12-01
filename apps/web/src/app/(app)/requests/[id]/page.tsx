import { Suspense } from "react";
import type { Metadata } from "next";

import { RequestDetail } from "@/components/request/request-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = {
  title: "Request",
};

export default async function RequestDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<DetailFallback />}>
      <RequestDetail id={decodeURIComponent(id)} />
    </Suspense>
  );
}

function DetailFallback() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading request">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
