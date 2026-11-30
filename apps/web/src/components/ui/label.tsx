import * as React from "react";

import { cn } from "@/lib/utils";

export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return (
    <label
      className={cn("text-caption font-semibold text-ink-muted", className)}
      {...props}
    />
  );
}
