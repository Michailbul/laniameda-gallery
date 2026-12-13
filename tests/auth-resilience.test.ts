import { describe, expect, test } from "bun:test";
import { describeAuthBackendError, isConvexPlanLimitError } from "../lib/auth-errors";

describe("auth backend error messaging", () => {
  test("detects Convex free-plan disabled deployment errors", () => {
    const raw = new Error(
      "[Request ID: d4d13b403c4d5b71] Server Error You have exceeded the free plan limits, so your deployments have been disabled. Please upgrade to a Pro plan or reach out to us at support@convex.dev for help.",
    );
    expect(isConvexPlanLimitError(raw)).toBe(true);
    const message = describeAuthBackendError(raw, "session");
    expect(message).toContain("Convex reached its free plan limit");
    expect(message).not.toContain("Request ID");
    expect(message).not.toContain("d4d13b403c4d5b71");
  });

  test("returns clear non-logout guidance for transient session errors", () => {
    const message = describeAuthBackendError(new Error("ECONNRESET"), "session");
    expect(isConvexPlanLimitError("ECONNRESET")).toBe(false);
    expect(message).toContain("You were not signed out");
  });

  test("returns clear login guidance when sign-in poll fails", () => {
    const message = describeAuthBackendError("Internal error", "login");
    expect(message).toContain("Could not finish sign-in");
  });
});
