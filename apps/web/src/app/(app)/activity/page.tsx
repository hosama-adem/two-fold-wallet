import type { Metadata } from "next";
import { Suspense } from "react";

import { ActivityScreen } from "@/components/activity/activity-screen";
import { FlowSkeleton } from "@/components/money-status/auth-gate";

export const metadata: Metadata = {
  title: "Activity",
};

export default function ActivityPage() {
  return (
    <Suspense fallback={<FlowSkeleton label="Loading activity" />}>
      <ActivityScreen />
    </Suspense>
  );
}
