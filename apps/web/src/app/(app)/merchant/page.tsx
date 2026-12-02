import type { Metadata } from "next";

import { ShopScreen } from "@/components/merchant/shop-screen";

export const metadata: Metadata = {
  title: "My shop",
};

export default function MerchantPage() {
  return <ShopScreen />;
}
