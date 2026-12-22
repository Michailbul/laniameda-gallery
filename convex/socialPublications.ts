import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { canActorAccessOwnerUserId, resolveUserIdCandidates } from "./authz";
import { resolveWorld } from "./worldCore";
import { resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import {
  socialFormatValidator,
  socialHandoffTargetValidator,
  socialMetricsValidator,
  socialPlatformValidator,
  socialStatusValidator,
} from "./socialPublicationValidators";
import {
  SOCIAL_LIMITS,
  defaultHandoffTargetFor,
  isPrivateWorldKey,
  lintSocialCopy,
  publicationsPageUrl,
  type SocialPlatform,
} from "../lib/social-publications";
import { isOwnerActor } from "../lib/tasks";

type Publication = Doc<"socialPublications">;

const bare = (value: string, prefix: string) => value.trim().replace(new RegExp(`^${prefix}:`, "i"), "");

const owns = (owner: string, row: { ownerUserId?: string } | null | undefined): boolean =>
  Boolean(row && canActorAccessOwnerUserId(owner, row.ownerUserId));

const trimOpt = (value: string | null | undefined, max: number, label: string): string | undefined => {
  if (value === null || value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) throw new ConvexError(`${label} is limited to ${max} characters.`);
  return trimmed;
};

const cleanActor = (value: string | undefined, fallback = "owner") => {
  const actor = value?.trim().slice(0, 80);
  return actor || fallback;
};

const requirePublication = async (ctx: QueryCtx, owner: string, rawId: string): Promise<Publication> => {
  const id = bare(rawId, "pub") as Id<"socialPublications">;
  const doc = await ctx.db.get(id);
  if (!doc || !owns(owner, doc)) throw new ConvexError("Social publication not found.");
  return doc;
};

const findByIngestKey = async (ctx: QueryCtx, owner: string, ingestKey: string) => {
  for (const candidate of resolveUserIdCandidates(owner)) {
    const hit = await ctx.db
      .query("socialPublications")
      .withIndex("by_owner_ingestKey", (q) => q.eq("ownerUserId", candidate).eq("ingestKey", ingestKey))
      .first();
    if (hit) return hit;
  }
  return null;
};

const readOwnedPublications = async (ctx: QueryCtx, owner: string, limit = 250): Promise<Publication[]> => {
  const rows: Publication[] = [];
  for (const candidate of resolveUserIdCandidates(owner)) {
    const part = await ctx.db
      .query("socialPublications")
      .withIndex("by_owner_updatedAt", (q) => q.eq("ownerUserId", candidate))
      .order("desc")
      .take(limit);
    rows.push(...part);
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt);
  return rows;
};

const resolveOwnedAssets = async (ctx: QueryCtx, owner: string, rawIds: string[] | undefined): Promise<Id<"assets">[]> => {
  if (!rawIds || rawIds.length === 0) return [];
  if (rawIds.length > SOCIAL_LIMITS.assets) {
    throw new ConvexError(`At most ${SOCIAL_LIMITS.assets} assets per publication.`);
  }
  const seen = new Set<string>();
  const out: Id<"assets">[] = [];
  for (const raw of rawIds) {
    const id = bare(raw, "asset") as Id<"assets">;
    if (seen.has(id)) continue;
    const asset = await ctx.db.get(id);
    if (!asset || !owns(owner, asset)) {
      throw new ConvexError(`Asset not found or not owned: asset:${id}`);
    }
    seen.add(id);
    out.push(id);
  }
  return out;
};

const hydratePublication = async (ctx: QueryCtx, pub: Publication, maxAssets = 4) => {
  const world = pub.worldFolderId ? await ctx.db.get(pub.worldFolderId) : null;
  const style = pub.styleId ? await ctx.db.get(pub.styleId) : null;
  const slice = pub.assetIds.slice(0, maxAssets);
  const assets = await Promise.all(
    slice.map(async (assetId) => {
      const asset = await ctx.db.get(assetId);
      if (!asset) {
        return { id: `asset:${assetId}`, missing: true as const };
      }
      const [url, thumbUrl] = await Promise.all([
        resolveAssetUrl(ctx, asset),
        resolveAssetThumbUrl(ctx, asset),
      ]);
      const prompt = asset.promptId ? await ctx.db.get(asset.promptId) : null;
      return {
        id: `asset:${asset._id}`,
        missing: false as const,
        kind: asset.kind,
        mimeType: asset.contentType,
        width: asset.width,
        height: asset.height,
        url,
        thumbUrl,
        caption: asset.description ?? asset.agentDescription,
        prompt: prompt?.text,
      };
    }),
  );

  return {
    ...pub,
    pubId: `pub:${pub._id}`,
    url: publicationsPageUrl(pub._id),
    worldName: world?.name,
    worldKey: world?.worldKey,
    styleName: style?.name,
    assetCount: pub.assetIds.length,
    assets,
  };
};

const computeDuplicateMatches = (
  existing: Publication[],
  args: {
    platform: SocialPlatform;
    assetIds?: Id<"assets">[];
    worldFolderId?: Id<"folders">;
    projectSlug?: string;
    title?: string;
    windowDays?: number;
    ignoreId?: Id<"socialPublications">;
  },
) => {
  const now = Date.now();
  const windowMs = (args.windowDays ?? 14) * 24 * 60 * 60 * 1000;
  const wantedAssets = new Set<string>(args.assetIds ?? []);
  const normTitle = args.title?.trim().toLowerCase();
  const normProject = args.projectSlug?.trim().toLowerCase();

  const exactAssetMatches: Array<{ id: string; title: string; status: string; publishedUrl?: string; sharedAssetIds: string[] }> = [];
  const recentWorldMatches: Array<{ id: string; title: string; status: string; scheduledFor?: number; publishedAt?: number }> = [];
  const titleMatches: Array<{ id: string; title: string; status: string; platform: string }> = [];

  for (const row of existing) {
    if (row.status === "archived" || (args.ignoreId && row._id === args.ignoreId)) continue;
    if (normTitle && row.title.trim().toLowerCase() === normTitle && row.platform === args.platform) {
      titleMatches.push({ id: `pub:${row._id}`, title: row.title, status: row.status, platform: row.platform });
    }
    if (row.platform !== args.platform) continue;

    if (wantedAssets.size > 0) {
      const shared = row.assetIds.filter((id) => wantedAssets.has(id)).map((id) => `asset:${id}`);
      if (shared.length > 0) {
        exactAssetMatches.push({
          id: `pub:${row._id}`,
          title: row.title,
          status: row.status,
          publishedUrl: row.publishedUrl,
          sharedAssetIds: shared,
        });
      }
    }

    const sameWorld =
      (args.worldFolderId && row.worldFolderId === args.worldFolderId) ||
      (normProject && row.projectSlug?.trim().toLowerCase() === normProject);
    const refTime = row.publishedAt ?? row.scheduledFor ?? row.updatedAt;
    if (sameWorld && Math.abs(now - refTime) <= windowMs) {
      recentWorldMatches.push({
        id: `pub:${row._id}`,
        title: row.title,
        status: row.status,
        scheduledFor: row.scheduledFor,
        publishedAt: row.publishedAt,
      });
    }
  }

  return {
    hasConflict: exactAssetMatches.length > 0 || titleMatches.length > 0,
    exactAssetMatches,
    recentWorldMatches,
    titleMatches,
  };
};

export const list = ownerQuery({
  args: {
    ownerUserId: v.optional(v.string()),
    status: v.optional(v.union(socialStatusValidator, v.literal("active"), v.literal("all"))),
    platform: v.optional(socialPlatformValidator),
    world: v.optional(v.string()),
    projectSlug: v.optional(v.string()),
    handoffTarget: v.optional(socialHandoffTargetValidator),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const limit = Math.min(Math.max(args.limit ?? SOCIAL_LIMITS.listDefault, 1), SOCIAL_LIMITS.listMax);
    let worldFolderId: Id<"folders"> | undefined;
    if (args.world) {
      const resolved = await resolveWorld(ctx, owner, args.world);
      worldFolderId = resolved._id;
    }

    const all = await readOwnedPublications(ctx, owner, 400);
    const statusMode = args.status ?? "active";
    const normProject = args.projectSlug?.trim().toLowerCase();

    const filtered = all.filter((row) => {
      if (statusMode === "active" && row.status === "archived") return false;
      if (statusMode !== "active" && statusMode !== "all" && row.status !== statusMode) return false;
      if (args.platform && row.platform !== args.platform) return false;
      if (worldFolderId && row.worldFolderId !== worldFolderId) return false;
      if (normProject && row.projectSlug?.trim().toLowerCase() !== normProject) return false;
      if (args.handoffTarget && row.handoffTarget !== args.handoffTarget) return false;
      return true;
    });

    const countsByStatus: Record<string, number> = {};
    const countsByPlatform: Record<string, number> = {};
    for (const row of all) {
      if (row.status !== "archived") {
        countsByPlatform[row.platform] = (countsByPlatform[row.platform] ?? 0) + 1;
      }
      countsByStatus[row.status] = (countsByStatus[row.status] ?? 0) + 1;
    }

    const items = await Promise.all(filtered.slice(0, limit).map((pub) => hydratePublication(ctx, pub, 4)));
    return {
      count: items.length,
      total: filtered.length,
      countsByStatus,
      countsByPlatform,
      url: publicationsPageUrl(),
      items,
    };
  },
});

export const get = ownerQuery({
  args: {
    ownerUserId: v.optional(v.string()),
    id: v.string(),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const pub = await requirePublication(ctx, owner, args.id);
    return await hydratePublication(ctx, pub, SOCIAL_LIMITS.assets);
  },
});

export const checkDuplicates = ownerQuery({
  args: {
    ownerUserId: v.optional(v.string()),
    platform: socialPlatformValidator,
    assetIds: v.optional(v.array(v.string())),
    world: v.optional(v.string()),
    projectSlug: v.optional(v.string()),
    title: v.optional(v.string()),
    windowDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    let worldFolderId: Id<"folders"> | undefined;
    if (args.world) {
      const resolved = await resolveWorld(ctx, owner, args.world);
      worldFolderId = resolved._id;
    }
    const assetIds = (args.assetIds ?? []).map((id) => bare(id, "asset") as Id<"assets">);
    const existing = await readOwnedPublications(ctx, owner, 400);
    return computeDuplicateMatches(existing, {
      platform: args.platform,
      assetIds,
      worldFolderId,
      projectSlug: args.projectSlug,
      title: args.title,
      windowDays: args.windowDays,
    });
  },
});

export const plan = ownerMutation({
  args: {
    ownerUserId: v.optional(v.string()),
    ingestKey: v.optional(v.string()),
    title: v.string(),
    platform: socialPlatformValidator,
    format: socialFormatValidator,
    world: v.optional(v.string()),
    styleId: v.optional(v.string()),
    projectSlug: v.optional(v.string()),
    accountHandle: v.optional(v.string()),
    handoffTarget: v.optional(socialHandoffTargetValidator),
    assetIds: v.optional(v.array(v.string())),
    localMediaPaths: v.optional(v.array(v.string())),
    caption: v.optional(v.string()),
    hook: v.optional(v.string()),
    threadItems: v.optional(v.array(v.string())),
    firstComment: v.optional(v.string()),
    ctaKeyword: v.optional(v.string()),
    hashtags: v.optional(v.array(v.string())),
    scheduledFor: v.optional(v.number()),
    status: v.optional(v.union(v.literal("draft"), v.literal("review"))),
    notes: v.optional(v.string()),
    actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const actor = cleanActor(args.actor, "owner");
    const ingestKey = trimOpt(args.ingestKey, SOCIAL_LIMITS.ingestKey, "ingestKey");
    if (ingestKey) {
      const existing = await findByIngestKey(ctx, owner, ingestKey);
      if (existing) {
        return {
          created: false,
          publication: await hydratePublication(ctx, existing, SOCIAL_LIMITS.assets),
          warnings: [] as string[],
        };
      }
    }

    const title = trimOpt(args.title, SOCIAL_LIMITS.title, "Title");
    if (!title) throw new ConvexError("A publication needs a title.");

    let worldFolderId: Id<"folders"> | undefined;
    let worldKey: string | undefined;
    let worldName: string | undefined;
    if (args.world) {
      const resolved = await resolveWorld(ctx, owner, args.world);
      worldFolderId = resolved._id;
      worldKey = resolved.worldKey;
      worldName = resolved.name;
    }

    let styleId: Id<"worldStyles"> | undefined;
    if (args.styleId) {
      const sid = bare(args.styleId, "style") as Id<"worldStyles">;
      const style = await ctx.db.get(sid);
      if (!style || !owns(owner, style)) throw new ConvexError(`Style not found: style:${sid}`);
      styleId = sid;
    }

    const assetIds = await resolveOwnedAssets(ctx, owner, args.assetIds);
    const caption = trimOpt(args.caption, SOCIAL_LIMITS.caption, "Caption");
    const hook = trimOpt(args.hook, SOCIAL_LIMITS.hook, "Hook");
    const privateBlocked = isPrivateWorldKey(worldKey, worldName);

    const existing = await readOwnedPublications(ctx, owner, 400);
    const dupes = computeDuplicateMatches(existing, {
      platform: args.platform,
      assetIds,
      worldFolderId,
      projectSlug: args.projectSlug,
      title,
    });

    const warnings: string[] = [];
    if (privateBlocked) {
      warnings.push(`World "${worldName ?? worldKey}" is marked private; owner approval with privacy override is required before release.`);
    }
    if (dupes.exactAssetMatches.length > 0) {
      warnings.push(
        `Duplicate asset overlap on ${args.platform} with ${dupes.exactAssetMatches.map((m) => `${m.id} (${m.status})`).join(", ")}.`,
      );
    }
    if (dupes.recentWorldMatches.length > 0) {
      warnings.push(
        `Recent ${args.platform} post(s) from this world/project within 14 days: ${dupes.recentWorldMatches.map((m) => `${m.id} "${m.title}"`).join(", ")}.`,
      );
    }
    warnings.push(...lintSocialCopy(caption), ...lintSocialCopy(hook));

    const now = Date.now();
    const id = await ctx.db.insert("socialPublications", {
      ownerUserId: owner,
      ingestKey,
      title,
      platform: args.platform,
      format: args.format,
      status: args.status ?? "draft",
      handoffTarget: args.handoffTarget ?? defaultHandoffTargetFor(args.platform),
      worldFolderId,
      styleId,
      projectSlug: trimOpt(args.projectSlug, SOCIAL_LIMITS.projectSlug, "projectSlug"),
      accountHandle: trimOpt(args.accountHandle, SOCIAL_LIMITS.accountHandle, "accountHandle"),
      assetIds,
      localMediaPaths: args.localMediaPaths?.map((p) => p.trim()).filter(Boolean).slice(0, SOCIAL_LIMITS.localMediaPaths),
      caption,
      hook,
      threadItems: args.threadItems?.map((t) => t.trim()).filter(Boolean).slice(0, SOCIAL_LIMITS.threadItems),
      firstComment: trimOpt(args.firstComment, SOCIAL_LIMITS.firstComment, "firstComment"),
      ctaKeyword: trimOpt(args.ctaKeyword, SOCIAL_LIMITS.ctaKeyword, "ctaKeyword"),
      hashtags: args.hashtags?.map((h) => h.trim().replace(/^#/, "")).filter(Boolean).slice(0, SOCIAL_LIMITS.hashtags),
      scheduledFor: args.scheduledFor,
      privateWorldBlocked: privateBlocked || undefined,
      notes: trimOpt(args.notes, SOCIAL_LIMITS.notes, "notes"),
      createdBy: actor,
      updatedBy: actor,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    const created = (await ctx.db.get(id))!;
    return {
      created: true,
      publication: await hydratePublication(ctx, created, SOCIAL_LIMITS.assets),
      warnings,
      duplicates: dupes,
    };
  },
});

export const update = ownerMutation({
  args: {
    ownerUserId: v.optional(v.string()),
    id: v.string(),
    title: v.optional(v.string()),
    platform: v.optional(socialPlatformValidator),
    format: v.optional(socialFormatValidator),
    world: v.optional(v.union(v.string(), v.null())),
    styleId: v.optional(v.union(v.string(), v.null())),
    projectSlug: v.optional(v.union(v.string(), v.null())),
    accountHandle: v.optional(v.union(v.string(), v.null())),
    handoffTarget: v.optional(socialHandoffTargetValidator),
    localHandoffPath: v.optional(v.union(v.string(), v.null())),
    assetIds: v.optional(v.array(v.string())),
    localMediaPaths: v.optional(v.array(v.string())),
    caption: v.optional(v.union(v.string(), v.null())),
    hook: v.optional(v.union(v.string(), v.null())),
    threadItems: v.optional(v.array(v.string())),
    firstComment: v.optional(v.union(v.string(), v.null())),
    ctaKeyword: v.optional(v.union(v.string(), v.null())),
    hashtags: v.optional(v.array(v.string())),
    scheduledFor: v.optional(v.union(v.number(), v.null())),
    status: v.optional(socialStatusValidator),
    externalDraftId: v.optional(v.union(v.string(), v.null())),
    externalDraftUrl: v.optional(v.union(v.string(), v.null())),
    notes: v.optional(v.union(v.string(), v.null())),
    expectedRevision: v.optional(v.number()),
    actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const actor = cleanActor(args.actor, "owner");
    const pub = await requirePublication(ctx, owner, args.id);

    if (args.expectedRevision !== undefined && args.expectedRevision !== pub.revision) {
      throw new ConvexError(`Revision mismatch: expected ${args.expectedRevision}, current is ${pub.revision}.`);
    }

    const patch: Partial<Publication> = {
      updatedBy: actor,
      updatedAt: Date.now(),
      revision: pub.revision + 1,
    };

    if (args.title !== undefined) {
      const title = trimOpt(args.title, SOCIAL_LIMITS.title, "Title");
      if (!title) throw new ConvexError("Title cannot be empty.");
      patch.title = title;
    }
    if (args.platform !== undefined) patch.platform = args.platform;
    if (args.format !== undefined) patch.format = args.format;
    if (args.handoffTarget !== undefined) patch.handoffTarget = args.handoffTarget;
    if (args.projectSlug !== undefined) patch.projectSlug = trimOpt(args.projectSlug, SOCIAL_LIMITS.projectSlug, "projectSlug");
    if (args.accountHandle !== undefined) patch.accountHandle = trimOpt(args.accountHandle, SOCIAL_LIMITS.accountHandle, "accountHandle");
    if (args.localHandoffPath !== undefined) patch.localHandoffPath = trimOpt(args.localHandoffPath, SOCIAL_LIMITS.url, "localHandoffPath");
    if (args.caption !== undefined) patch.caption = trimOpt(args.caption, SOCIAL_LIMITS.caption, "Caption");
    if (args.hook !== undefined) patch.hook = trimOpt(args.hook, SOCIAL_LIMITS.hook, "Hook");
    if (args.firstComment !== undefined) patch.firstComment = trimOpt(args.firstComment, SOCIAL_LIMITS.firstComment, "firstComment");
    if (args.ctaKeyword !== undefined) patch.ctaKeyword = trimOpt(args.ctaKeyword, SOCIAL_LIMITS.ctaKeyword, "ctaKeyword");
    if (args.scheduledFor !== undefined) patch.scheduledFor = args.scheduledFor ?? undefined;
    if (args.externalDraftId !== undefined) patch.externalDraftId = trimOpt(args.externalDraftId, SOCIAL_LIMITS.externalId, "externalDraftId");
    if (args.externalDraftUrl !== undefined) patch.externalDraftUrl = trimOpt(args.externalDraftUrl, SOCIAL_LIMITS.url, "externalDraftUrl");
    if (args.notes !== undefined) patch.notes = trimOpt(args.notes, SOCIAL_LIMITS.notes, "notes");

    if (args.threadItems !== undefined) {
      patch.threadItems = args.threadItems.map((t) => t.trim()).filter(Boolean).slice(0, SOCIAL_LIMITS.threadItems);
    }
    if (args.hashtags !== undefined) {
      patch.hashtags = args.hashtags.map((h) => h.trim().replace(/^#/, "")).filter(Boolean).slice(0, SOCIAL_LIMITS.hashtags);
    }
    if (args.localMediaPaths !== undefined) {
      patch.localMediaPaths = args.localMediaPaths.map((p) => p.trim()).filter(Boolean).slice(0, SOCIAL_LIMITS.localMediaPaths);
    }
    if (args.assetIds !== undefined) {
      patch.assetIds = await resolveOwnedAssets(ctx, owner, args.assetIds);
    }

    if (args.world !== undefined) {
      if (args.world === null) {
        patch.worldFolderId = undefined;
        patch.privateWorldBlocked = undefined;
      } else {
        const resolved = await resolveWorld(ctx, owner, args.world);
        patch.worldFolderId = resolved._id;
        patch.privateWorldBlocked = isPrivateWorldKey(resolved.worldKey, resolved.name) || undefined;
      }
    }

    if (args.styleId !== undefined) {
      if (args.styleId === null) {
        patch.styleId = undefined;
      } else {
        const sid = bare(args.styleId, "style") as Id<"worldStyles">;
        const style = await ctx.db.get(sid);
        if (!style || !owns(owner, style)) throw new ConvexError(`Style not found: style:${sid}`);
        patch.styleId = sid;
      }
    }

    if (args.status !== undefined && args.status !== pub.status) {
      const ownerCall = isOwnerActor(actor);
      const isPrivate = patch.privateWorldBlocked ?? pub.privateWorldBlocked;
      const hasApproval = Boolean(pub.releaseApprovedAt);

      if (args.status === "approved" && !ownerCall) {
        throw new ConvexError("Only Michael can approve a publication for release. Leave status as review.");
      }
      if ((args.status === "handoff_muse" || args.status === "scheduled" || args.status === "published") && !ownerCall && !hasApproval) {
        throw new ConvexError(`Publication must be approved by Michael before moving to ${args.status}.`);
      }
      if ((args.status === "approved" || args.status === "handoff_muse" || args.status === "scheduled" || args.status === "published") && isPrivate && !pub.privacyOverride && !ownerCall) {
        throw new ConvexError("This publication belongs to a private world and requires explicit owner privacy override.");
      }
      if (args.status === "approved" && ownerCall && !pub.releaseApprovedAt) {
        patch.releaseApprovedAt = Date.now();
        patch.releaseApprovedBy = actor;
      }
      patch.status = args.status;
    }

    await ctx.db.patch(pub._id, patch);
    const updated = (await ctx.db.get(pub._id))!;
    const warnings = [...lintSocialCopy(updated.caption), ...lintSocialCopy(updated.hook)];
    return {
      publication: await hydratePublication(ctx, updated, SOCIAL_LIMITS.assets),
      warnings,
    };
  },
});

export const approve = ownerMutation({
  args: {
    ownerUserId: v.optional(v.string()),
    id: v.string(),
    scheduledFor: v.optional(v.number()),
    handoffTarget: v.optional(socialHandoffTargetValidator),
    privacyOverride: v.optional(v.boolean()),
    actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const actor = cleanActor(args.actor, "owner");
    if (!isOwnerActor(actor)) {
      throw new ConvexError("Only the gallery owner can approve a publication for release.");
    }
    const pub = await requirePublication(ctx, owner, args.id);
    if (pub.privateWorldBlocked && !args.privacyOverride && !pub.privacyOverride) {
      throw new ConvexError("This publication is from a private world. Confirm privacyOverride to approve release.");
    }
    const now = Date.now();
    await ctx.db.patch(pub._id, {
      status: "approved",
      releaseApprovedAt: now,
      releaseApprovedBy: actor,
      ...(args.scheduledFor !== undefined ? { scheduledFor: args.scheduledFor } : {}),
      ...(args.handoffTarget !== undefined ? { handoffTarget: args.handoffTarget } : {}),
      ...(args.privacyOverride ? { privacyOverride: true } : {}),
      updatedBy: actor,
      updatedAt: now,
      revision: pub.revision + 1,
    });
    const updated = (await ctx.db.get(pub._id))!;
    return await hydratePublication(ctx, updated, SOCIAL_LIMITS.assets);
  },
});

export const recordPublish = ownerMutation({
  args: {
    ownerUserId: v.optional(v.string()),
    id: v.string(),
    publishedUrl: v.string(),
    externalPostId: v.optional(v.string()),
    publishedAt: v.optional(v.number()),
    metrics: v.optional(socialMetricsValidator),
    notes: v.optional(v.string()),
    actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const actor = cleanActor(args.actor, "owner");
    const pub = await requirePublication(ctx, owner, args.id);
    const publishedUrl = trimOpt(args.publishedUrl, SOCIAL_LIMITS.url, "publishedUrl");
    if (!publishedUrl) throw new ConvexError("publishedUrl is required.");

    const now = Date.now();
    await ctx.db.patch(pub._id, {
      status: "published",
      publishedUrl,
      externalPostId: trimOpt(args.externalPostId, SOCIAL_LIMITS.externalId, "externalPostId") ?? pub.externalPostId,
      publishedAt: args.publishedAt ?? pub.publishedAt ?? now,
      metrics: args.metrics ?? pub.metrics,
      notes: args.notes !== undefined ? trimOpt(args.notes, SOCIAL_LIMITS.notes, "notes") : pub.notes,
      updatedBy: actor,
      updatedAt: now,
      revision: pub.revision + 1,
    });
    const updated = (await ctx.db.get(pub._id))!;
    return await hydratePublication(ctx, updated, SOCIAL_LIMITS.assets);
  },
});

export const remove = ownerMutation({
  args: {
    ownerUserId: v.optional(v.string()),
    id: v.string(),
    hardDelete: v.optional(v.boolean()),
    confirmed: v.optional(v.boolean()),
    actor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const owner = args.ownerUserId!;
    const actor = cleanActor(args.actor, "owner");
    const pub = await requirePublication(ctx, owner, args.id);
    if (args.hardDelete) {
      if (!isOwnerActor(actor) || !args.confirmed) {
        throw new ConvexError("Permanent deletion requires owner confirmation.");
      }
      await ctx.db.delete(pub._id);
      return { ok: true, deleted: true, id: `pub:${pub._id}` };
    }
    await ctx.db.patch(pub._id, {
      status: "archived",
      updatedBy: actor,
      updatedAt: Date.now(),
      revision: pub.revision + 1,
    });
    return { ok: true, archived: true, id: `pub:${pub._id}` };
  },
});
