import { ConvexError, v } from "convex/values";
import { signedOwnerQuery } from "./actor";
import type { Doc, Id } from "./_generated/dataModel";
import { canActorAccessOwnerUserId, resolveUserIdCandidates } from "./authz";
import { assetRoleValidator } from "./validators";
import { galleryAssetResultValidator, hydrateGalleryAssetResults } from "./galleryAssetResults";
import { buildMenuFilterPredicate, isHiddenSkillExample, isSkillExampleRole, matchesAssetRole, matchesMenuFilters, resolveNamedTagFilters } from "./assets";
import { archivedAssetLookup } from "./assetVisibility";
import { dedupeIds } from "./helpers";
import { galleryAssetSearchText } from "../lib/gallery-search";

const ORDER = "owner-candidate-createdAt-desc" as const;
// onlySuperLiked reads the ready images through their own index.
const SUPER_ORDER = "owner-candidate-superLikedAt-desc" as const;
// sortBy: "likedAt" reads recently liked images newest-liked-first.
const LIKED_ORDER = "owner-candidate-likedAt-desc" as const;
type OwnerCursor = { v: 1; key: string; owner: number; cursor: string | null };
type FolderCursor = { v: 2; key: string; folder: number; phase: "links" | "primary"; cursor: string | null };

export const listAssetsPage = signedOwnerQuery({
  args: {
    ownerUserId: v.string(), cursor: v.optional(v.union(v.string(), v.null())), pageSize: v.optional(v.number()),
    kind: v.optional(v.union(v.literal("image"), v.literal("video"))),
    folderId: v.optional(v.id("folders")), includeDescendants: v.optional(v.boolean()),
    includeSkillExamples: v.optional(v.boolean()), includeWorkflowAssets: v.optional(v.boolean()), modelName: v.optional(v.string()), assetRole: assetRoleValidator,
    tagNames: v.optional(v.array(v.string())), anyTagNames: v.optional(v.array(v.string())), excludeTagNames: v.optional(v.array(v.string())),
    tagIdGroups: v.optional(v.array(v.array(v.id("tags")))), excludeTagIds: v.optional(v.array(v.id("tags"))),
    excludeFolderIds: v.optional(v.array(v.id("folders"))),
    pieceType: v.optional(v.union(v.literal("character"), v.literal("location"), v.literal("scene"), v.literal("inspiration"))),
    medium: v.optional(v.union(v.literal("animation"), v.literal("live-action"))),
    onlyLiked: v.optional(v.boolean()), onlyStarred: v.optional(v.boolean()), search: v.optional(v.string()),
    // The frames Michael super liked: ready to use. Newest super like first.
    onlySuperLiked: v.optional(v.boolean()),
    // Default false: soft-archived assets (D) stay out of agent listings.
    includeArchived: v.optional(v.boolean()),
    // "likedAt": reads timestamped likes newest-liked-first via by_owner_likedAt.
    sortBy: v.optional(v.union(v.literal("createdAt"), v.literal("likedAt"))),
  },
  returns: v.object({ assets: v.array(galleryAssetResultValidator), cursor: v.union(v.string(), v.null()), isDone: v.boolean(), scannedCount: v.number(), order: v.union(v.literal(ORDER), v.literal(SUPER_ORDER), v.literal(LIKED_ORDER)), includesSkillExamples: v.boolean(), includesWorkflowAssets: v.boolean() }),
  handler: async (ctx, input) => {
    const { cursor: rawCursor, pageSize: rawSize, ...filters } = input;
    const pageSize = rawSize ?? 100;
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) throw new ConvexError("pageSize must be an integer from 1 to 200.");
    const key = JSON.stringify(filters);
    const owners = resolveUserIdCandidates(input.ownerUserId);
    const ownerSet = new Set(owners);
    // Skill examples belong to their Skill; list them only on request.
    const includesWorkflowAssets = (input.includeSkillExamples ?? input.includeWorkflowAssets) === true;
    const args = await resolveNamedTagFilters(ctx, input);
    const byLikedAt = input.sortBy === "likedAt" && !input.onlySuperLiked;
    const order = input.onlySuperLiked ? SUPER_ORDER : byLikedAt ? LIKED_ORDER : ORDER;
    if (!args) return { assets: [], cursor: null, isDone: true, scannedCount: 0, order, includesSkillExamples: includesWorkflowAssets, includesWorkflowAssets };
    const isArchived = input.includeArchived === true
      ? async (_id: Id<"assets">) => false
      : await archivedAssetLookup(ctx, input.ownerUserId);
    let folders: Set<Id<"folders">> | undefined;
    let folderList: Id<"folders">[] | undefined;
    if (args.folderId) {
      const folder = await ctx.db.get(args.folderId);
      if (!folder || !canActorAccessOwnerUserId(args.ownerUserId, folder.ownerUserId)) throw new ConvexError("Collection not found.");
      folders = new Set([args.folderId]);
      if (args.includeDescendants) {
        const children = await ctx.db.query("folders").withIndex("by_parent", q => q.eq("parentFolderId", args.folderId!)).collect();
        for (const child of children) if (canActorAccessOwnerUserId(args.ownerUserId, child.ownerUserId)) folders.add(child._id);
      }
      folderList = [...folders];
    }

    const predicate = await buildMenuFilterPredicate(ctx, { ...args, excludeFolderIds: undefined });
    const excludedFolders = new Set(args.excludeFolderIds ?? []);
    const search = args.search?.trim().toLowerCase();
    const matchesAsset = (asset: Doc<"assets">) =>
      (includesWorkflowAssets || !isHiddenSkillExample(asset, args.assetRole)) &&
      matchesMenuFilters(predicate, asset) && (!args.kind || asset.kind === args.kind) &&
      matchesAssetRole(asset.assetRole, args.assetRole) && (!args.modelName || asset.modelName === args.modelName) &&
      (!args.onlyLiked || asset.isLiked === true) && (!args.onlySuperLiked || Boolean(asset.superLikedAt)) &&
      (!args.onlyStarred || Boolean(asset.starredAt));

    const loadFolderIds = async (rows: Doc<"assets">[]) => {
      const folderIdsByAssetId = new Map<Id<"assets">, Id<"folders">[]>();
      const linkedFolderIdsByAssetId = new Map<Id<"assets">, Set<Id<"folders">>>();
      await Promise.all(rows.map(async (asset) => {
        const links = await ctx.db
          .query("assetFolders")
          .withIndex("by_asset", (q) => q.eq("assetId", asset._id))
          .collect();
        const linked = new Set(links.map((link) => link.folderId));
        linkedFolderIdsByAssetId.set(asset._id, linked);
        folderIdsByAssetId.set(
          asset._id,
          dedupeIds([asset.folderId, ...linked].filter((id): id is Id<"folders"> => Boolean(id))),
        );
      }));
      return { folderIdsByAssetId, linkedFolderIdsByAssetId };
    };

    // Fast path: folder-scoped listings paginate the target folder(s)' own
    // membership index instead of scanning the entire vault of assets.
    if (folderList && !args.onlySuperLiked && !byLikedAt) {
      let fState: FolderCursor = { v: 2, key, folder: 0, phase: "links", cursor: null };
      if (rawCursor) {
        try {
          const parsed = JSON.parse(rawCursor) as FolderCursor;
          if (
            parsed.v !== 2 || parsed.key !== key ||
            !Number.isInteger(parsed.folder) || parsed.folder < 0 || parsed.folder >= folderList.length ||
            (parsed.phase !== "links" && parsed.phase !== "primary") ||
            !(parsed.cursor === null || typeof parsed.cursor === "string")
          ) throw new Error("Invalid cursor");
          fState = parsed;
        } catch { throw new ConvexError("Invalid cursor or listing filters changed. Restart the listing."); }
      }

      const currentFolderId = folderList[fState.folder]!;
      const earlierFolders = new Set(folderList.slice(0, fState.folder));
      let scannedCount = 0;
      let pageIsDone = false;
      let continueCursor: string | null = null;
      const candidates: Doc<"assets">[] = [];
      const seenInPage = new Set<Id<"assets">>();

      if (fState.phase === "links") {
        const batch = await ctx.db
          .query("assetFolders")
          .withIndex("by_folder_createdAt", (q) => q.eq("folderId", currentFolderId))
          .order("desc")
          .paginate({ cursor: fState.cursor, numItems: pageSize });
        scannedCount = batch.page.length;
        pageIsDone = batch.isDone;
        continueCursor = batch.continueCursor;
        const uniqueAssetIds = dedupeIds(batch.page.map((link) => link.assetId));
        const docs = await Promise.all(uniqueAssetIds.map((id) => ctx.db.get(id)));
        for (const asset of docs) {
          if (!asset || !ownerSet.has(asset.ownerUserId ?? "") || seenInPage.has(asset._id)) continue;
          if (!matchesAsset(asset)) continue;
          seenInPage.add(asset._id);
          candidates.push(asset);
        }
      } else {
        const batch = await ctx.db
          .query("assets")
          .withIndex("by_folder_createdAt", (q) => q.eq("folderId", currentFolderId))
          .order("desc")
          .paginate({ cursor: fState.cursor, numItems: pageSize });
        scannedCount = batch.page.length;
        pageIsDone = batch.isDone;
        continueCursor = batch.continueCursor;
        for (const asset of batch.page) {
          if (!ownerSet.has(asset.ownerUserId ?? "") || seenInPage.has(asset._id)) continue;
          if (!matchesAsset(asset)) continue;
          seenInPage.add(asset._id);
          candidates.push(asset);
        }
      }

      // Deduplicate across multi-folder / links+primary phases and drop excluded
      // collections BEFORE hydrating prompts, tags, and bookmarks.
      const { folderIdsByAssetId, linkedFolderIdsByAssetId } = await loadFolderIds(candidates);
      const kept: Doc<"assets">[] = [];
      for (const asset of candidates) {
        if (await isArchived(asset._id)) continue;
        const memberFolders = folderIdsByAssetId.get(asset._id) ?? [];
        if (memberFolders.some((id) => excludedFolders.has(id))) continue;
        if (memberFolders.some((id) => earlierFolders.has(id))) continue;
        if (fState.phase === "primary" && linkedFolderIdsByAssetId.get(asset._id)?.has(currentFolderId)) {
          continue;
        }
        kept.push(asset);
      }

      const hydrated = await hydrateGalleryAssetResults(ctx, kept, { ownerMarks: true, folderIdsByAssetId });
      const assets = search ? hydrated.filter((asset) => galleryAssetSearchText(asset).includes(search)) : hydrated;

      let next: FolderCursor | null = null;
      if (!pageIsDone) {
        next = { ...fState, cursor: continueCursor };
      } else if (fState.phase === "links") {
        next = { v: 2, key, folder: fState.folder, phase: "primary", cursor: null };
      } else if (fState.folder + 1 < folderList.length) {
        next = { v: 2, key, folder: fState.folder + 1, phase: "links", cursor: null };
      }
      return {
        assets,
        cursor: next ? JSON.stringify(next) : null,
        isDone: next === null,
        scannedCount,
        order,
        includesSkillExamples: includesWorkflowAssets,
        includesWorkflowAssets,
      };
    }

    let state: OwnerCursor = { v: 1, key, owner: 0, cursor: null };
    if (rawCursor) {
      try {
        const parsed = JSON.parse(rawCursor) as OwnerCursor;
        if (parsed.v !== 1 || parsed.key !== key || !Number.isInteger(parsed.owner) || parsed.owner < 0 || parsed.owner >= owners.length || !(parsed.cursor === null || typeof parsed.cursor === "string")) throw new Error("Invalid cursor");
        state = parsed;
      } catch { throw new ConvexError("Invalid cursor or listing filters changed. Restart the listing."); }
    }
    const owner = owners[state.owner];
    const assetRole = args.assetRole === "workflow_asset" ? "skill_example" : args.assetRole;
    const query = args.onlySuperLiked
      ? ctx.db.query("assets").withIndex("by_owner_superLikedAt", q => q.eq("ownerUserId", owner).gt("superLikedAt", 0))
      : byLikedAt
        ? ctx.db.query("assets").withIndex("by_owner_likedAt", q => q.eq("ownerUserId", owner).gt("likedAt", 0))
        : args.onlyLiked
          ? ctx.db.query("assets").withIndex("by_owner_isLiked_createdAt", q => q.eq("ownerUserId", owner).eq("isLiked", true))
      : args.modelName
        ? ctx.db.query("assets").withIndex("by_owner_modelName_createdAt", q => q.eq("ownerUserId", owner).eq("modelName", args.modelName!))
        : assetRole && !isSkillExampleRole(assetRole)
          ? ctx.db.query("assets").withIndex("by_owner_assetRole_createdAt", q => q.eq("ownerUserId", owner).eq("assetRole", assetRole))
          : args.kind
            ? ctx.db.query("assets").withIndex("by_owner_kind_createdAt", q => q.eq("ownerUserId", owner).eq("kind", args.kind!))
            : ctx.db.query("assets").withIndex("by_owner_createdAt", q => q.eq("ownerUserId", owner));
    // Native Convex cursors include tie-breakers; no timestamp offsets or capped
    // scans. Empty filtered pages still carry a continuation cursor.
    const batch = await query.order("desc").paginate({ cursor: state.cursor, numItems: pageSize });
    const matched: Doc<"assets">[] = [];
    for (const asset of batch.page) {
      if (!matchesAsset(asset)) continue;
      if (await isArchived(asset._id)) continue;
      matched.push(asset);
    }
    let rows = matched;
    let folderIdsByAssetId: Map<Id<"assets">, Id<"folders">[]> | undefined;
    if (folders || excludedFolders.size > 0) {
      ({ folderIdsByAssetId } = await loadFolderIds(matched));
      rows = matched.filter((asset) => {
        const ids = folderIdsByAssetId!.get(asset._id) ?? [];
        if (folders && !ids.some((id) => folders.has(id))) return false;
        if (ids.some((id) => excludedFolders.has(id))) return false;
        return true;
      });
    }
    const hydrated = await hydrateGalleryAssetResults(ctx, rows, { ownerMarks: true, folderIdsByAssetId });
    const assets = search ? hydrated.filter((asset) => galleryAssetSearchText(asset).includes(search)) : hydrated;
    const isDone = batch.isDone && state.owner === owners.length - 1;
    const next: OwnerCursor = batch.isDone ? { v: 1, key, owner: state.owner + 1, cursor: null } : { ...state, cursor: batch.continueCursor };
    return { assets, cursor: isDone ? null : JSON.stringify(next), isDone, scannedCount: batch.page.length, order, includesSkillExamples: includesWorkflowAssets, includesWorkflowAssets };
  },
});
