"use client";

import { useCallback, useEffect, useState } from "react";

import { readHideBalances, writeHideBalances } from "@/lib/preferences";

/**
 * Hide-on-screen balance toggle, remembered in localStorage.
 * Screen readers still get an explicit "hidden" label via MoneyText — amounts do not leak.
 */
export function useHideBalances() {
  const [hidden, setHidden] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setHidden(readHideBalances());
    setReady(true);
  }, []);

  const setHideBalances = useCallback((next: boolean) => {
    setHidden(next);
    writeHideBalances(next);
  }, []);

  const toggle = useCallback(() => {
    setHideBalances(!hidden);
  }, [hidden, setHideBalances]);

  return { hidden, ready, setHideBalances, toggle };
}
