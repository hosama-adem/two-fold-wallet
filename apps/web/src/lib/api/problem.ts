import { z } from "zod";

export const problemSchema = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  status: z.number().optional(),
  detail: z.string().optional(),
  code: z.string().optional(),
  request_id: z.string().optional(),
  tries_remaining: z.number().nullable().optional(),
  locked_until: z.string().nullable().optional(),
  limit: z.string().nullable().optional(),
  remaining_minor: z.number().nullable().optional(),
});

export type Problem = z.infer<typeof problemSchema>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: Problem;

  constructor(status: number, problem: Problem) {
    super(problem.detail || problem.title || "Request failed");
    this.name = "ApiError";
    this.status = status;
    this.code = problem.code ?? "unknown";
    this.problem = problem;
  }
}

export async function readProblem(res: Response): Promise<Problem> {
  try {
    const json: unknown = await res.json();
    const parsed = problemSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data;
    }
  } catch {
    // fall through
  }
  return {
    status: res.status,
    title: res.statusText || "Error",
    detail: "Something went wrong.",
    code: "unknown",
  };
}

/** Map RFC 9457 problems onto react-hook-form fields when possible. */
export function mapProblemToFields(
  problem: Problem,
): { form?: string; fields?: Record<string, string> } {
  const detail = problem.detail ?? problem.title ?? "Something went wrong.";
  const lower = detail.toLowerCase();
  const fields: Record<string, string> = {};

  if (lower.includes("phone")) fields.phone = detail;
  if (lower.includes("password")) fields.password = detail;
  if (lower.includes("display")) fields.display_name = detail;
  if (lower.includes("code") || lower.includes("otp")) fields.code = detail;
  if (lower.includes("pin") && !lower.includes("password")) fields.pin = detail;
  if (lower.includes("old_pin") || lower.includes("current pin")) fields.old_pin = detail;

  if (Object.keys(fields).length > 0) {
    return { fields };
  }
  return { form: detail };
}
