import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ownerSessionMutation, signedOwnerQuery } from "./actor";
import { canActorAccessOwnerUserId } from "./authz";
import { SOUNDTRACK_HINT, SOUNDTRACK_LIMIT, soundtrackType } from "../lib/world-soundtrack";

const worldArgs = { ownerUserId: v.string(), folderId: v.id("folders") };
const readTrack = (ctx: QueryCtx, folderId: Id<"folders">) =>
  ctx.db.query("worldSoundtracks").withIndex("by_folder", q => q.eq("folderId", folderId)).unique();

const isWorld = (folder: Doc<"folders">) =>
  !folder.parentFolderId && !folder.kind && Boolean(folder.worldKey || (folder.showcased && folder.slug));

async function ownedWorld(ctx: QueryCtx, owner: string, folderId: Id<"folders">) {
  const folder = await ctx.db.get(folderId);
  if (!folder || !canActorAccessOwnerUserId(owner, folder.ownerUserId) || !isWorld(folder)) {
    throw new ConvexError("World not found.");
  }
  return folder;
}

export async function sharedSoundtrackUrl(ctx: QueryCtx, folder: Doc<"folders">) {
  if (!folder.showcased || !isWorld(folder)) return undefined;
  const track = await readTrack(ctx, folder._id);
  return track?.shared ? (await ctx.storage.getUrl(track.storageId)) ?? undefined : undefined;
}

export async function deleteWorldSoundtrack(ctx: MutationCtx, folderId: Id<"folders">) {
  const track = await readTrack(ctx, folderId);
  if (!track) return;
  await ctx.storage.delete(track.storageId);
  await ctx.db.delete(track._id);
}

export const get = signedOwnerQuery({
  args: worldArgs,
  returns: v.union(v.null(), v.object({
    storageId: v.id("_storage"), name: v.string(), url: v.string(), shared: v.boolean(),
  })),
  handler: async (ctx, { ownerUserId, folderId }) => {
    await ownedWorld(ctx, ownerUserId, folderId);
    const track = await readTrack(ctx, folderId);
    if (!track) return null;
    const url = await ctx.storage.getUrl(track.storageId);
    if (!url) throw new ConvexError("Soundtrack file unavailable.");
    return { storageId: track.storageId, name: track.name, shared: track.shared, url };
  },
});

export const update = ownerSessionMutation({
  args: {
    ...worldArgs,
    expected: v.union(v.id("_storage"), v.null()),
    change: v.union(
      v.object({ type: v.literal("upload"), storageId: v.id("_storage"), name: v.string(), sha256: v.string() }),
      v.object({ type: v.literal("share"), shared: v.boolean() }),
      v.object({ type: v.literal("remove") }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { ownerUserId, folderId, expected, change }) => {
    const world = await ownedWorld(ctx, ownerUserId, folderId);
    const current = await readTrack(ctx, folderId);
    if (change.type === "upload" && current?.storageId === change.storageId) return null;
    if (change.type === "remove" && !current) return null;
    // A replacement in another tab must never be published or removed by a stale control.
    if ((current?.storageId ?? null) !== expected) {
      throw new ConvexError("The soundtrack changed. Check the current track and try again.");
    }
    if (change.type === "share") {
      if (!current) throw new ConvexError("Upload a soundtrack first.");
      if (change.shared && !(world.showcased && world.slug)) throw new ConvexError("This world has no public pitch page.");
      await ctx.db.patch(current._id, { shared: change.shared });
    } else if (change.type === "remove") {
      await deleteWorldSoundtrack(ctx, folderId);
    } else {
      const file = await ctx.db.system.get(change.storageId);
      const name = change.name.trim();
      const mime = soundtrackType(name);
      if (!file || file.sha256 !== change.sha256 || file._creationTime < Date.now() - 15 * 60_000) {
        throw new ConvexError("Upload the audio file again.");
      }
      if (!name || name.length > 255 || !mime ||
          file.contentType !== mime || !file.size || file.size > SOUNDTRACK_LIMIT) {
        throw new ConvexError(SOUNDTRACK_HINT);
      }
      const used = await ctx.db.query("worldSoundtracks")
        .withIndex("by_storage", q => q.eq("storageId", change.storageId)).unique();
      if (used) throw new ConvexError("Upload a separate copy for this world.");
      // Validate before touching the old file. Every new recording starts private.
      if (current) await deleteWorldSoundtrack(ctx, folderId);
      await ctx.db.insert("worldSoundtracks", { folderId, storageId: change.storageId, name, shared: false });
    }
    return null;
  },
});
