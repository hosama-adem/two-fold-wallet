"use client";

import { useEffect, useRef, useState } from "react";

/** Observe a sentinel element; true while it is within `rootMargin` of view. */
export function useOnScreen<T extends Element>(rootMargin = "320px") {
  const ref = useRef<T | null>(null);
  const [onScreen, setOnScreen] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([entry]) => setOnScreen(Boolean(entry?.isIntersecting)),
      { rootMargin },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [rootMargin]);

  return { ref, onScreen };
}
