"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Observe a sentinel element; true while it is within `rootMargin` of view.
 * The node is state, not a ref read inside an effect: the sentinel often
 * mounts after the first paint (once the list leaves its skeleton), and a
 * ref read on that first effect would miss it forever.
 */
export function useOnScreen<T extends Element>(rootMargin = "320px") {
  const [node, setNode] = useState<T | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  const ref = useCallback((element: T | null) => {
    setNode(element);
  }, []);

  useEffect(() => {
    if (!node || typeof IntersectionObserver === "undefined") {
      setOnScreen(false);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setOnScreen(Boolean(entry?.isIntersecting)),
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, rootMargin]);

  return { ref, onScreen };
}
