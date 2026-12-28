import { NextResponse } from "next/server";
import { z } from "zod";
import { api } from "@/convex/_generated/api";
import { AgentAuthError, requireAgentAuth, type AgentTokenScope } from "@/lib/server/agent-auth";
import { getServerConvexClient } from "@/lib/server/convex";
import { clientErrorMessage } from "@/lib/server/route-error";
import {
  socialApproveSchema,
  socialDuplicateCheckSchema,
  socialGetSchema,
  socialListSchema,
  socialPlanSchema,
  socialRecordPublishSchema,
  socialUpdateSchema,
} from "@/lib/social-publications";

const actions = ["list", "get", "plan", "update", "approve", "record_publish", "check_duplicates"] as const;

const scopeFor = (action: (typeof actions)[number]): AgentTokenScope => {
  if (action === "list" || action === "get" || action === "check_duplicates") return "gallery:read";
  return "gallery:write";
};

export async function POST(request: Request) {
  try {
    const body = z.record(z.string(), z.unknown()).parse(await request.json().catch(() => null));
    const action = z.enum(actions).parse(body.action);
    const agent = await requireAgentAuth(request, scopeFor(action));
    const ownerUserId = agent.ownerUserId;
    const client = getServerConvexClient(ownerUserId);
    const actor = `agent:${agent.label || agent.tokenPrefix}`.slice(0, 80);

    if (action === "list") {
      const input = socialListSchema.parse(body);
      const result = await client.query(api.socialPublications.list, {
        ownerUserId,
        status: input.status,
        platform: input.platform,
        world: input.world,
        projectSlug: input.projectSlug,
        handoffTarget: input.handoffTarget,
        limit: input.limit,
      });
      return NextResponse.json(result);
    }

    if (action === "get") {
      const input = socialGetSchema.parse(body);
      const publication = await client.query(api.socialPublications.get, {
        ownerUserId,
        id: input.id,
      });
      return NextResponse.json({ publication });
    }

    if (action === "check_duplicates") {
      const input = socialDuplicateCheckSchema.parse(body);
      const result = await client.query(api.socialPublications.checkDuplicates, {
        ownerUserId,
        platform: input.platform,
        assetIds: input.assetIds,
        world: input.world,
        projectSlug: input.projectSlug,
        title: input.title,
        windowDays: input.windowDays,
      });
      return NextResponse.json(result);
    }

    if (action === "plan") {
      const input = socialPlanSchema.parse(body);
      const result = await client.mutation(api.socialPublications.plan, {
        ownerUserId,
        ingestKey: input.ingestKey,
        title: input.title,
        platform: input.platform,
        format: input.format,
        world: input.world,
        styleId: input.styleId,
        projectSlug: input.projectSlug,
        accountHandle: input.accountHandle,
        handoffTarget: input.handoffTarget,
        assetIds: input.assetIds,
        localMediaPaths: input.localMediaPaths,
        caption: input.caption,
        hook: input.hook,
        threadItems: input.threadItems,
        firstComment: input.firstComment,
        ctaKeyword: input.ctaKeyword,
        hashtags: input.hashtags,
        scheduledFor: input.scheduledFor,
        status: input.status,
        notes: input.notes,
        actor,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "update") {
      const input = socialUpdateSchema.parse(body);
      const result = await client.mutation(api.socialPublications.update, {
        ownerUserId,
        id: input.id,
        title: input.title,
        platform: input.platform,
        format: input.format,
        world: input.world,
        styleId: input.styleId,
        projectSlug: input.projectSlug,
        accountHandle: input.accountHandle,
        handoffTarget: input.handoffTarget,
        localHandoffPath: input.localHandoffPath,
        assetIds: input.assetIds,
        localMediaPaths: input.localMediaPaths,
        caption: input.caption,
        hook: input.hook,
        threadItems: input.threadItems,
        firstComment: input.firstComment,
        ctaKeyword: input.ctaKeyword,
        hashtags: input.hashtags,
        scheduledFor: input.scheduledFor,
        status: input.status,
        privacyOverride: input.privacyOverride,
        externalDraftId: input.externalDraftId,
        externalDraftUrl: input.externalDraftUrl,
        notes: input.notes,
        expectedRevision: input.expectedRevision,
        actor,
      });
      return NextResponse.json({ ok: true, ...result });
    }

    if (action === "approve") {
      const input = socialApproveSchema.parse(body);
      const publication = await client.mutation(api.socialPublications.approve, {
        ownerUserId,
        id: input.id,
        scheduledFor: input.scheduledFor,
        handoffTarget: input.handoffTarget,
        privacyOverride: input.privacyOverride,
        actor,
      });
      return NextResponse.json({ ok: true, publication });
    }

    const input = socialRecordPublishSchema.parse(body);
    const publication = await client.mutation(api.socialPublications.recordPublish, {
      ownerUserId,
      id: input.id,
      publishedUrl: input.publishedUrl,
      externalPostId: input.externalPostId,
      publishedAt: input.publishedAt,
      metrics: input.metrics,
      notes: input.notes,
      actor,
    });
    return NextResponse.json({ ok: true, publication });
  } catch (error) {
    if (error instanceof AgentAuthError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Invalid social publication payload.", issues: error.issues }, { status: 400 });
    }
    return NextResponse.json({ error: clientErrorMessage(error, "Social publication request failed.") }, { status: 400 });
  }
}
