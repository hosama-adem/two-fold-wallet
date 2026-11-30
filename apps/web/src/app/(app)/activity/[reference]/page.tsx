import type { Metadata } from "next";

import { ReceiptScreen } from "@/components/activity/receipt-screen";

export const metadata: Metadata = {
  title: "Receipt",
};

export default async function ReceiptPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  return <ReceiptScreen reference={decodeURIComponent(reference)} />;
}
