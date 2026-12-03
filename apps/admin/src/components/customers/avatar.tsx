import { cn } from "@/lib/utils";

export function Avatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full",
        size === "lg"
          ? "h-16 w-16 bg-highland font-display text-title text-white"
          : "h-10 w-10 bg-highland/10 font-semibold text-highland",
      )}
    >
      {(first + last).toUpperCase() || "?"}
    </span>
  );
}
