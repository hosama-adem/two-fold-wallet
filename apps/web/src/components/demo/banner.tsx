import { DEMO_BANNER, isDemoMode } from "@/lib/demo";

/**
 * Portfolio strip. The green is the light-mode highland in both themes so the
 * white sentence stays readable when the app flips to night.
 */
export function DemoBanner() {
  if (!isDemoMode()) return null;
  return (
    <div role="note" className="relative z-40 bg-[#0F4A38] text-white dark:bg-[#083024]">
      <div className="mx-auto flex w-full max-w-shell items-center gap-3 px-4 py-2">
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-sm bg-[#B8893B] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#07140F]">
          <span aria-hidden className="flex gap-px">
            <span className="inline-block h-2.5 w-px bg-[#07140F]" />
            <span className="inline-block h-2.5 w-px bg-[#07140F]" />
          </span>
          Sandbox
        </span>
        <p className="text-caption leading-snug">{DEMO_BANNER}</p>
      </div>
    </div>
  );
}
