const CONVEX_PLAN_LIMIT_RE =
  /exceeded the free plan limits|deployments have been disabled/i;

export function isConvexPlanLimitError(raw: unknown): boolean {
  const text = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  return CONVEX_PLAN_LIMIT_RE.test(text);
}

export function describeAuthBackendError(
  raw: unknown,
  context: "session" | "login" = "session",
): string {
  if (isConvexPlanLimitError(raw)) {
    return "The gallery database is paused because Convex reached its free plan limit. Upgrade Convex to get back in.";
  }
  if (context === "login") {
    return "Could not finish sign-in because the gallery server returned an error. Try again in a moment.";
  }
  return "Could not reach the gallery right now. You were not signed out — try again in a moment.";
}
