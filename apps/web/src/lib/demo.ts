/** The sentence on the portfolio banner. Keep it exact. */
export const DEMO_BANNER = "Simulated money. Twofold is a portfolio project.";

type DemoEnv = {
  NEXT_PUBLIC_DEMO_MODE?: string;
  NEXT_PUBLIC_DEMO_OTP?: string;
};

function demoEnv(env?: DemoEnv): DemoEnv {
  return env ?? (process.env as DemoEnv);
}

/** True when this build is the public demo. NEXT_PUBLIC_* is fixed at build time. */
export function isDemoMode(env?: DemoEnv): boolean {
  return demoEnv(env).NEXT_PUBLIC_DEMO_MODE === "true";
}

/**
 * The code every visitor types. Null outside demo mode.
 * Default matches backend DEMO_OTP / demo.PublishedOTP.
 */
export function publishedDemoOTP(env?: DemoEnv): string | null {
  const source = demoEnv(env);
  if (!isDemoMode(source)) return null;
  const code = source.NEXT_PUBLIC_DEMO_OTP || "424242";
  return /^\d{6}$/.test(code) ? code : null;
}
