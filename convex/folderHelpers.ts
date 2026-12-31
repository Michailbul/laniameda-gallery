import { ConvexError } from "convex/values";
import { type Id } from "./_generated/dataModel";
import { type MutationCtx } from "./_generated/server";
import { canActorAccessOwnerUserId } from "./authz";

export const normalizeFolderName = (name: string) =>
  name.trim().replace(/\s+/g, " ");

export const canonicalFolderName = (name: string) =>
  normalizeFolderName(name).toLowerCase();

export const ensureFolderOwnership = async (
  ctx: MutationCtx,
  ownerUserId: string,
  folderId: Id<"folders"> | undefined,
) => {
  if (!folderId) {
    return;
  }

  const folder = await ctx.db.get(folderId);
  if (!folder) {
    throw new ConvexError("Folder not found.");
  }

  if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
    throw new ConvexError("Folder does not belong to this user.");
  }

};

// Self-healing denormalized member count. Recounts a folder's assetFolders
// links from the index and patches folders.memberCount when it changed. Call
// after any mutation that inserts or deletes links for the folder — a full
// recount per touched folder is cheap, exact, and immune to the ±1 drift
// that killed hand-maintained counters.
export const recountFolderMembers = async (
  ctx: MutationCtx,
  folderIds: Iterable<Id<"folders"> | undefined>,
) => {
  const unique = new Set<Id<"folders">>();
  for (const folderId of folderIds) {
    if (folderId) unique.add(folderId);
  }
  for (const folderId of unique) {
    const folder = await ctx.db.get(folderId);
    if (!folder) continue;
    const links = await ctx.db
      .query("assetFolders")
      .withIndex("by_folder_createdAt", (q) =>
        q.eq("folderId", folderId).gte("createdAt", 0),
      )
      .collect();
    const memberCount = new Set(
      links
        .filter((link) => !link.excludedFromCount)
        .map((link) => link.assetId),
    ).size;
    if (folder.memberCount !== memberCount) {
      await ctx.db.patch(folderId, { memberCount });
    }
  }
};

// O(1) incremental folder memberCount adjustment for single-asset hotpaths
// (hotkey 2 drop, archive, restore). Avoids scanning every assetFolders row
// in a large collection and prevents OCC read-set conflicts on rapid presses.
// Falls back to a full recount when memberCount is missing or would go negative.
export const adjustFolderMemberCounts = async (
  ctx: MutationCtx,
  deltas: ReadonlyMap<Id<"folders">, number>,
) => {
  const fallback: Id<"folders">[] = [];
  for (const [folderId, delta] of deltas) {
    if (delta === 0) continue;
    const folder = await ctx.db.get(folderId);
    if (!folder) continue;
    if (folder.memberCount === undefined || folder.memberCount + delta < 0) {
      fallback.push(folderId);
      continue;
    }
    await ctx.db.patch(folderId, { memberCount: folder.memberCount + delta });
  }
  if (fallback.length > 0) {
    await recountFolderMembers(ctx, fallback);
  }
};
