const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "application/pdf"]);

export function documentKeyFor(file: { name: string; type: string; size: number }): string | null {
  if (!ALLOWED.has(file.type)) return null;
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > MAX_BYTES) return null;
  const base = file.name
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  if (!base) return null;
  return `local/${base}`;
}

export const DOCUMENT_ACCEPT = "image/jpeg,image/png,application/pdf";
export const DOCUMENT_HINT = "JPEG, PNG, or PDF, under 5 MB. Twofold records the file name with your application.";
