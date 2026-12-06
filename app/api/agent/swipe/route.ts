import { NextResponse } from "next/server";
import { api } from "@/convex/_generated/api";
import { AgentAuthError, requireAgentAuth } from "@/lib/server/agent-auth";
import { getServerConvexClient } from "@/lib/server/convex";
import { clientErrorMessage } from "@/lib/server/route-error";

// Michael's swipes from /swipe, newest first, for agents and the portfolio
// export: GET ?since=<ms|ISO>&limit=<n>&undone=1. The battle ladder (his
// frames by score): GET ?view=ladder&side=best|worst&world=<key>&limit=<n>.
// Read-only; deciding is his alone and happens on the phone.
const timeValue = (value: string | null) => {
  if (!value) return undefined;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) return asNumber;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
};

export async function GET(request: Request) {
  try {
    const agent = await requireAgentAuth(request, "gallery:read");
    const params = new URL(request.url).searchParams;
    const limit = Number(params.get("limit") ?? "") || undefined;
    const client = getServerConvexClient(agent.ownerUserId);
    if (params.get("view") === "ladder") {
      const rows = await client.query(api.swipe.ladder, {
        ownerUserId: agent.ownerUserId,
        world: params.get("world") || undefined,
        side: params.get("side") === "worst" ? "worst" : "best",
        limit,
      });
      return NextResponse.json({
        count: rows.length,
        ladder: rows.map((row, index) => ({
          rank: index + 1, asset: `asset:${row.frame.assetId}`, score: row.rating, wins: row.wins, losses: row.losses,
          world: row.world || undefined, thumb: row.frame.small || row.frame.src,
        })),
      });
    }
    const decisions = await client.query(api.swipe.listDecisions, {
      ownerUserId: agent.ownerUserId,
      since: timeValue(params.get("since")),
      limit,
      includeUndone: params.get("undone") === "1",
    });
    return NextResponse.json({
      count: decisions.length,
      decisions: decisions.map((row) => ({ ...row, asset: row.assetId ? `asset:${row.assetId}` : undefined, at: new Date(row.at).toISOString() })),
    });
  } catch (error) {
    if (error instanceof AgentAuthError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: clientErrorMessage(error, "Swipe ledger request failed.") }, { status: 400 });
  }
}
