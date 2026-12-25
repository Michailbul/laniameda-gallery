import { deleteWorldSoundtrack } from "./worldSoundtracks";
import { folderScopeValidator, projectDetailsValidator } from "./projectValidators";
import { recordWorldChange, worldIdOfFolder } from "./worldCore";
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { v, ConvexError } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  canonicalFolderName,
  normalizeFolderName,
} from "./folderHelpers";
import {
  canActorAccessOwnerUserId,
  resolveUserIdCandidates,
} from "./authz";
import { collectAssetsForFolder } from "./assets";
import { canonicalTagKey, findTagIdsByCanonicalKeys } from "./helpers";
import { resolveAssetThumbUrl, resolveAssetUrl } from "./r2_url";
import {
  COLLECTION_GROUP_MAX_LENGTH,
  normalizeCollectionGroup,
  orderChildCollections,
} from "../lib/collection-groups";
import { ownerMutation, ownerQuery, signedOwnerQuery } from "./actor";
import { publicCollectionCountsReady, syncPublicCollectionMembership } from "./publicCollectionCounts";
import { archivedAssetLookup, isHiddenSkillExampleAsset, syncAssetFolderCountFlags } from "./assetVisibility";
import { rehomeFolderMoodboards } from "./moodboards";

export const validateOwnedFolders = signedOwnerQuery({
  args: { ownerUserId: v.string(), folderIds: v.array(v.id("folders")) },
  returns: v.array(v.id("folders")),
  handler: async (ctx, args) => {
    if (args.folderIds.length > 100) throw new ConvexError("At most 100 collections per operation.");
    const ids = [...new Set(args.folderIds)];
    for (const id of ids) {
      const folder = await ctx.db.get(id);
      if (!folder || !canActorAccessOwnerUserId(args.ownerUserId, folder.ownerUserId)) {
        throw new ConvexError("Collection not found.");
      }
    }
    return ids;
  },
});

export const folderKindValidator = v.optional(
  v.union(
    v.literal("storybook"),
  ),
);

export const folderReturnValidator = v.object({
  _id: v.id("folders"),
  _creationTime: v.number(),
  ownerUserId: v.optional(v.string()),
  name: v.string(),
  normalizedName: v.optional(v.string()),
  description: v.optional(v.string()),
  kind: folderKindValidator,
  parentFolderId: v.optional(v.id("folders")),
  coverAssetId: v.optional(v.id("assets")),
  pinnedAt: v.optional(v.number()),
  showcased: v.optional(v.boolean()),
  showcaseFeatured: v.optional(v.boolean()),
  showcaseOrder: v.optional(v.number()),
  slug: v.optional(v.string()),
  tasteCollection: v.optional(v.boolean()),
  hiddenFromGallery: v.optional(v.boolean()),
  group: v.optional(v.string()),
  sortOrder: v.optional(v.number()),
  memberCount: v.optional(v.number()),
  publicMemberCount: v.optional(v.number()),
  worldKey: v.optional(v.string()),
  universeRootId: v.optional(v.id("folders")),
  mjFolderId: v.optional(v.string()),
  mjFolderName: v.optional(v.string()),
  project: v.optional(projectDetailsValidator),
  scope: v.optional(folderScopeValidator),
  worldPage: v.optional(
    v.object({
      allMembers: v.optional(v.boolean()),
      heroReelAssetId: v.optional(v.id("assets")),
      leadAssetIds: v.optional(v.array(v.id("assets"))),
      heroInserts: v.optional(v.array(v.object({ assetIds: v.array(v.id("assets")) }))),
      sides: v.optional(
        v.array(v.object({ key: v.string(), label: v.string(), folderId: v.id("folders") })),
      ),
    }),
  ),
  createdAt: v.optional(v.number()),
  updatedAt: v.optional(v.number()),
});

// Display group and order of a child collection. Undefined keeps the stored
// value, null (or a blank group) clears it.
const clearableGroup = v.optional(v.union(v.string(), v.null()));
const clearableSortOrder = v.optional(v.union(v.number(), v.null()));

const groupFrom = (value: string | null) => {
  const group = normalizeCollectionGroup(value);
  if (group && group.length > COLLECTION_GROUP_MAX_LENGTH) {
    throw new ConvexError(
      `A collection group is at most ${COLLECTION_GROUP_MAX_LENGTH} characters.`,
    );
  }
  return group;
};

const sortOrderFrom = (value: number | null) => {
  if (value === null) return undefined;
  if (!Number.isFinite(value)) {
    throw new ConvexError("A collection sort order must be a finite number.");
  }
  return value;
};

// Sub-collection names are unique per parent, not globally: "Characters" can
// exist under several story collections. Namespacing the canonical name with
// the parent id keeps the by_owner_normalizedName uniqueness (and the ingest
// name-resolution path, which only ever targets root collections) intact.
const scopedNormalizedName = (
  name: string,
  parentFolderId: string | undefined,
) =>
  parentFolderId
    ? `${parentFolderId}/${canonicalFolderName(name)}`
    : canonicalFolderName(name);

// Guard shared by createFolder / setFolderParent: a valid parent is an owned,
// plain, root-level collection. Nesting is exactly one level deep: a root
// collection ("Dear Annete") holds sub-collections ("Dari", a beat, an inbox);
// a sub-collection holds none. Storybooks never nest either way. What a piece
// IS (character / location / scene) is a tag, not a folder.
type FolderKind = Doc<"folders">["kind"];

// Plain collections and storybooks can sit inside a root collection: a
// storybook is a child of its world. Storybooks never hold children
// themselves (assertValidParent).
const assertNestableKind = (kind: FolderKind) => {
  if (kind !== undefined && kind !== "storybook") {
    throw new ConvexError("Only plain collections and storybooks can sit inside another collection.");
  }
};

const assertValidParent = async (
  ctx: MutationCtx,
  ownerUserId: string,
  parentFolderId: Id<"folders">,
) => {
  const parent = await ctx.db.get(parentFolderId);
  if (!parent) {
    throw new ConvexError("Parent collection not found.");
  }
  if (!canActorAccessOwnerUserId(ownerUserId, parent.ownerUserId)) {
    throw new ConvexError("Parent collection does not belong to this user.");
  }
  // Only plain collections nest; storybooks are leaves.
  if (parent.kind !== undefined) {
    throw new ConvexError("Only plain collections can contain sub-collections.");
  }
  // One level deep: a sub-collection never holds sub-collections.
  if (parent.parentFolderId !== undefined) {
    throw new ConvexError("Sub-collections can't be nested further.");
  }
  return parent;
};

const dedupeById = <T extends { _id: string }>(rows: T[]) => {
  const seen = new Set<string>();
  return rows.filter((row) => {
    if (seen.has(row._id)) return false;
    seen.add(row._id);
    return true;
  });
};

export const createFolder = ownerMutation({
  args: {
    ownerUserId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    kind: folderKindValidator,
    // Create as a sub-collection of this plain, root-level collection.
    parentFolderId: v.optional(v.id("folders")),
    // Display group inside the world ("Styles") and order. Applied to an
    // existing folder of the same name too; null clears.
    group: clearableGroup,
    sortOrder: clearableSortOrder,
  },
  returns: v.object({
    folderId: v.id("folders"),
    created: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const ownerUserIds = resolveUserIdCandidates(ownerUserId);

    const name = normalizeFolderName(args.name);
    if (!name) {
      throw new ConvexError("Folder name is required.");
    }

    if (args.parentFolderId !== undefined) {
      assertNestableKind(args.kind);
      await assertValidParent(ctx, ownerUserId, args.parentFolderId);
    }

    const normalizedName = scopedNormalizedName(name, args.parentFolderId);
    const hasDescription = args.description !== undefined;
    const description = hasDescription
      ? args.description?.trim() || undefined
      : undefined;
    const group = args.group === undefined ? undefined : groupFrom(args.group);
    const sortOrder =
      args.sortOrder === undefined ? undefined : sortOrderFrom(args.sortOrder);
    let existing = null;
    for (const ownerCandidate of ownerUserIds) {
      existing = await ctx.db
        .query("folders")
        .withIndex("by_owner_normalizedName", (q) =>
          q.eq("ownerUserId", ownerCandidate).eq("normalizedName", normalizedName),
        )
        .unique();
      if (existing) {
        break;
      }
    }
    if (existing) {
      // Upsert never converts kinds: turning a collection into a storybook in place would silently re-interpret its whole
      // membership. Same name + different kind = a real conflict.
      if ((existing.kind ?? undefined) !== (args.kind ?? undefined)) {
        throw new ConvexError(
          `"${name}" already exists as a different kind of collection.`,
        );
      }
      const nextDescription = hasDescription
        ? description
        : existing.description;
      const nextGroup = args.group === undefined ? existing.group : group;
      const nextSortOrder =
        args.sortOrder === undefined ? existing.sortOrder : sortOrder;
      if (
        existing.name !== name ||
        existing.description !== nextDescription ||
        existing.normalizedName !== normalizedName ||
        existing.group !== nextGroup ||
        existing.sortOrder !== nextSortOrder
      ) {
        const now = Date.now();
        await ctx.db.patch(existing._id, {
          name,
          description: nextDescription,
          normalizedName,
          group: nextGroup,
          sortOrder: nextSortOrder,
          createdAt: existing.createdAt ?? now,
          updatedAt: now,
        });
      }
      return { folderId: existing._id, created: false };
    }

    const now = Date.now();
    const folderId = await ctx.db.insert("folders", {
      ownerUserId,
      name,
      normalizedName,
      description,
      kind: args.kind,
      parentFolderId: args.parentFolderId,
      ...(group !== undefined ? { group } : {}),
      ...(sortOrder !== undefined ? { sortOrder } : {}),
      createdAt: now,
      updatedAt: now,
    });

    return { folderId, created: true };
  },
});

export const listFolders = ownerQuery({
  args: {
    ownerUserId: v.string(),
  },
  returns: v.array(folderReturnValidator),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const ownerUserIds = resolveUserIdCandidates(ownerUserId);
    const folders = [];
    for (const ownerCandidate of ownerUserIds) {
      const foldersForOwner = await ctx.db
        .query("folders")
        .withIndex("by_owner_normalizedName", (q) =>
          q.eq("ownerUserId", ownerCandidate).gte("normalizedName", ""),
        )
        .collect();
      folders.push(...foldersForOwner);
    }

    const countsReady = await publicCollectionCountsReady(ctx);
    return dedupeById(folders)
      .map((folder) => ({
        ...folder,
        publicMemberCount: countsReady ? (folder.publicMemberCount ?? 0) : undefined,
      }))
      .sort((left, right) =>
        String(left.normalizedName ?? "").localeCompare(String(right.normalizedName ?? "")),
      );
  },
});

export const updateFolder = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    // Omit to keep the current name (e.g. when only the group changes).
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    // Re-file this folder in the hierarchy. Omit to leave parentage alone;
    // pass null to lift it back to root. Lets an existing collection be moved
    // inside another without recreating it.
    parentFolderId: v.optional(v.union(v.id("folders"), v.null())),
    // Display group inside the world and order; null clears.
    group: clearableGroup,
    sortOrder: clearableSortOrder,
  },
  returns: v.id("folders"),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const ownerUserIds = resolveUserIdCandidates(ownerUserId);

    const requestedName =
      args.name === undefined ? undefined : normalizeFolderName(args.name);
    if (requestedName !== undefined && !requestedName) {
      throw new ConvexError("Folder name is required.");
    }

    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    const name = requestedName ?? folder.name;

    const reparenting = args.parentFolderId !== undefined;
    const nextParentFolderId = reparenting
      ? (args.parentFolderId ?? undefined)
      : folder.parentFolderId;
    // Worlds are separate: a world never nests, and a shelf never carries
    // its pieces, boards and stories from one world into another.
    if (reparenting && nextParentFolderId !== folder.parentFolderId) {
      if (folder.worldKey && nextParentFolderId !== undefined) {
        throw new ConvexError(`"${folder.name}" is a world and stays a root collection.`);
      }
      const fromWorld = await worldIdOfFolder(ctx, folder._id);
      const toWorld = nextParentFolderId ? await worldIdOfFolder(ctx, nextParentFolderId) : null;
      if (fromWorld && toWorld && fromWorld !== toWorld) {
        throw new ConvexError("A shelf cannot move into another world here. To move it with its pieces on purpose, use world_move (journaled, undoable).");
      }
    }
    if (reparenting && nextParentFolderId !== undefined) {
      if (nextParentFolderId === args.folderId) {
        throw new ConvexError("A folder can't be its own parent.");
      }
      assertNestableKind(folder.kind);
      await assertValidParent(ctx, ownerUserId, nextParentFolderId);
      // Moving a world under another world would strand its own children,
      // since only a root folder can be a parent.
      const children = await ctx.db
        .query("folders")
        .withIndex("by_parent", (q) => q.eq("parentFolderId", args.folderId))
        .first();
      if (children) {
        throw new ConvexError(
          "This collection holds sub-collections — empty it before filing it inside a world.",
        );
      }
    }

    const normalizedName = scopedNormalizedName(name, nextParentFolderId);
    let duplicate = null;
    for (const ownerCandidate of ownerUserIds) {
      duplicate = await ctx.db
        .query("folders")
        .withIndex("by_owner_normalizedName", (q) =>
          q.eq("ownerUserId", ownerCandidate).eq("normalizedName", normalizedName),
        )
        .unique();
      if (duplicate) {
        break;
      }
    }
    if (duplicate && duplicate._id !== args.folderId) {
      throw new ConvexError("A folder with this name already exists.");
    }

    const description = args.description === undefined
      ? folder.description
      : args.description.trim() || undefined;

    await ctx.db.patch(args.folderId, {
      name,
      normalizedName,
      description,
      ...(args.group !== undefined ? { group: groupFrom(args.group) } : {}),
      ...(args.sortOrder !== undefined
        ? { sortOrder: sortOrderFrom(args.sortOrder) }
        : {}),
      ...(reparenting ? { parentFolderId: nextParentFolderId } : {}),
      // A folder filed inside a world is published through that world, never
      // on its own; drop the flags so it can't linger on the public home.
      ...(reparenting && nextParentFolderId !== undefined
        ? { showcased: undefined, showcaseFeatured: undefined }
        : {}),
      updatedAt: Date.now(),
    });

    // A change to a world's shelf or storybook goes into its journal.
    const worldId = await worldIdOfFolder(ctx, args.folderId) ?? await worldIdOfFolder(ctx, folder.parentFolderId);
    if (worldId && args.folderId !== worldId) {
      const after = (await ctx.db.get(args.folderId))!;
      const state = (row: typeof folder) => ({
        folderId: row._id, name: row.name, normalizedName: row.normalizedName, description: row.description, group: row.group,
        sortOrder: row.sortOrder, parentFolderId: row.parentFolderId, kind: row.kind,
      });
      await recordWorldChange(ctx, {
        ownerUserId, worldFolderId: worldId, op: "shelf.update", targetType: folder.kind === "storybook" ? "storybook" : "shelf",
        targetId: args.folderId, summary: `Updated "${after.name}" in the gallery`,
        before: { ...state(folder), showcased: folder.showcased, showcaseFeatured: folder.showcaseFeatured }, after: state(after), actor: "gallery",
      });
    }

    return args.folderId;
  },
});

// Pin/unpin a collection — pinned rows float first.
export const setFolderPinned = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    pinned: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    await ctx.db.patch(args.folderId, {
      pinnedAt: args.pinned ? Date.now() : undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Hide/show a collection in the owner's main gallery grid. The flag only
// affects the unscoped browse (see skipHiddenCollections on the gallery
// reads); the collection itself, search and agent queries are untouched.
export const setFolderHiddenFromGallery = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    hidden: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    await ctx.db.patch(args.folderId, {
      // Store the flag only when on, same as showcased.
      hiddenFromGallery: args.hidden ? true : undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Toggle a collection or storybook onto the public home.
// Sub-collections can never be showcased — they are
// publicly only as the sections of a showcased world.
//
// Showcasing publishes the SET, not its members: every public read filters to
// assets the owner individually marked isPublic, so flipping this flag can
// never expose a private asset.
export const setFolderShowcased = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    showcased: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    if (folder.parentFolderId !== undefined) {
      throw new ConvexError(
        "Sub-collections are shown inside their parent — showcase the parent collection instead.",
      );
    }
    await ctx.db.patch(args.folderId, {
      // Store the flag only when on; clearing it keeps the by_showcased index
      // free of stale `false` rows. Un-showcasing also drops featured.
      showcased: args.showcased ? true : undefined,
      showcaseFeatured: args.showcased ? folder.showcaseFeatured : undefined,
      // A world is addressed by slug at /w/<slug>. Assign on first showcase
      // and keep it stable afterwards, so a published link never rots when
      // the folder is renamed or briefly unpublished. Assigned for every
      // showcased root folder — a plain collection with sub-collections
      // publishes as a world too.
      slug:
        args.showcased && !folder.slug
          ? await allocateWorldSlug(ctx, folder.name)
          : folder.slug,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// URL-safe slug for a showcased world, unique across the folders table.
// Collides only on same-named collections, which get a -2, -3, … suffix.
const allocateWorldSlug = async (ctx: MutationCtx, name: string) => {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "world";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const taken = await ctx.db
      .query("folders")
      .withIndex("by_slug", (q) => q.eq("slug", candidate))
      .first();
    if (!taken) return candidate;
  }
  return `${base}-${Date.now()}`;
};

// Feature a showcased set on the public home (large hero treatment above the
// regular stacks). Featuring implies showcasing; un-featuring keeps the set
// showcased as a regular stack.
export const setFolderFeatured = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    featured: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    if (folder.parentFolderId !== undefined) {
      throw new ConvexError(
        "Sub-collections are shown inside their parent — feature the parent collection instead.",
      );
    }
    await ctx.db.patch(args.folderId, {
      showcased: args.featured ? true : folder.showcased,
      showcaseFeatured: args.featured ? true : undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Mark a plain collection as THE taste collection: its members are exactly
// what the public showcase home's inspiration grid shows. At most one per
// owner — setting it clears the flag from any other folder.
export const setTasteCollection = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    taste: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }
    if (folder.kind !== undefined) {
      throw new ConvexError(
        "Only a plain collection can be the taste collection.",
      );
    }
    if (args.taste) {
      const current = await ctx.db
        .query("folders")
        .withIndex("by_tasteCollection", (q) => q.eq("tasteCollection", true))
        .collect();
      for (const other of current) {
        if (other._id === args.folderId) continue;
        if (!canActorAccessOwnerUserId(ownerUserId, other.ownerUserId)) continue;
        await ctx.db.patch(other._id, {
          tasteCollection: undefined,
          updatedAt: Date.now(),
        });
      }
    }
    await ctx.db.patch(args.folderId, {
      // Store the flag only when on, keeping the index free of stale rows.
      tasteCollection: args.taste ? true : undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Deletes a folder and everything that points at it: membership links, the
// legacy assets.folderId / prompts.folderId pointers. Sub-collections are promoted to root rather than deleted. Shared by
// the owner-facing mutation and the collection cleanup migration.
export const cascadeDeleteFolder = async (
  ctx: MutationCtx,
  folderId: Id<"folders">,
  ownerUserIds: string[],
) => {
  const assets = [];
  const assetFolderLinks = [];
  for (const ownerCandidate of ownerUserIds) {
    const assetsForOwner = await ctx.db
      .query("assets")
      .withIndex("by_owner_folder_createdAt", (q) =>
        q.eq("ownerUserId", ownerCandidate).eq("folderId", folderId).gte("createdAt", 0),
      )
      .collect();
    assets.push(...assetsForOwner);

    const linksForOwner = await ctx.db
      .query("assetFolders")
      .withIndex("by_owner_folder_createdAt", (q) =>
        q.eq("ownerUserId", ownerCandidate).eq("folderId", folderId).gte("createdAt", 0),
      )
      .collect();
    assetFolderLinks.push(...linksForOwner);
    for (const link of linksForOwner) {
      const asset = await ctx.db.get(link.assetId);
      if (asset) {
        assets.push(asset);
      }
    }
  }
  for (const asset of dedupeById(assets)) {
    if (asset.folderId === folderId) {
      await ctx.db.patch(asset._id, { folderId: undefined });
    }
  }
  for (const link of dedupeById(assetFolderLinks)) {
    await ctx.db.delete(link._id);
  }
  for (const asset of dedupeById(assets)) {
    await syncPublicCollectionMembership(ctx, asset._id);
  }

  const prompts = [];
  for (const ownerCandidate of ownerUserIds) {
    const promptsForOwner = await ctx.db
      .query("prompts")
      .withIndex("by_owner_folder_createdAt", (q) =>
        q.eq("ownerUserId", ownerCandidate).eq("folderId", folderId).gte("createdAt", 0),
      )
      .collect();
    prompts.push(...promptsForOwner);
  }
  for (const prompt of prompts) {
    await ctx.db.patch(prompt._id, { folderId: undefined });
  }

  // Skills filed here leave the collection; the skills themselves stay.
  const skillLinks = await ctx.db
    .query("skillFolders")
    .withIndex("by_folder_createdAt", (q) =>
      q.eq("folderId", folderId).gte("createdAt", 0),
    )
    .collect();
  for (const link of skillLinks) {
    await ctx.db.delete(link._id);
  }
  // A child collection's moodboards move up to its world; a root's are
  // deleted with their items. Assets stay either way.
  const folder = await ctx.db.get(folderId);
  if (folder) {
    await rehomeFolderMoodboards(ctx, folder, ownerUserIds);
  }
  // Promote sub-collections to root instead of orphaning them. Their
  // canonical name is re-scoped; on a rare root-level name collision the
  // old (parent-prefixed) normalizedName is kept — still unique, and only
  // used for dedupe/sort.
  const children = await ctx.db
    .query("folders")
    .withIndex("by_parent", (q) => q.eq("parentFolderId", folderId))
    .collect();
  for (const child of children) {
    const rootName = canonicalFolderName(child.name);
    let collision = null;
    for (const ownerCandidate of ownerUserIds) {
      collision = await ctx.db
        .query("folders")
        .withIndex("by_owner_normalizedName", (q) =>
          q.eq("ownerUserId", ownerCandidate).eq("normalizedName", rootName),
        )
        .unique();
      if (collision) break;
    }
    await ctx.db.patch(child._id, {
      parentFolderId: undefined,
      ...(collision && collision._id !== child._id
        ? {}
        : { normalizedName: rootName }),
      updatedAt: Date.now(),
    });
  }

  await deleteWorldSoundtrack(ctx, folderId);
  await ctx.db.delete(folderId);
  return {
    assetsUpdated: dedupeById(assets).length,
    promptsUpdated: dedupeById(prompts).length,
  };
};

export const deleteFolder = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
  },
  returns: v.object({
    folderId: v.id("folders"),
    deleted: v.boolean(),
    assetsUpdated: v.number(),
    promptsUpdated: v.number(),
  }),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const ownerUserIds = resolveUserIdCandidates(ownerUserId);

    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      return {
        folderId: args.folderId,
        deleted: false,
        assetsUpdated: 0,
        promptsUpdated: 0,
      };
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }

    const result = await cascadeDeleteFolder(ctx, args.folderId, ownerUserIds);
    return { folderId: args.folderId, deleted: true, ...result };
  },
});

// How many member thumbnails a collection card gets in the collections view.
const COLLECTION_PREVIEW_LIMIT = 4;
// How deep to walk membership when building ONE card on its own (a parent's
// child stacks). The cover is fetched directly, so the scan only has to fill
// the preview stack — counts come from folderAssetCounts.
const COLLECTION_PREVIEW_SCAN = COLLECTION_PREVIEW_LIMIT;
// Reads the all-collections summary may spend on preview thumbs. Convex stops
// a query at 4,096 reads; each card costs about two reads per member (link +
// asset) plus the cover, so with ~100 collections the old 24-deep scan blew
// the limit. The per-card depth shrinks as the vault grows.
const COLLECTION_SUMMARY_PREVIEW_READ_BUDGET = 2400;
const previewScanForCount = (collectionCount: number) =>
  Math.max(
    1,
    Math.min(
      COLLECTION_PREVIEW_LIMIT,
      Math.floor(
        COLLECTION_SUMMARY_PREVIEW_READ_BUDGET / Math.max(1, collectionCount) / 2,
      ) - 1,
    ),
  );

const collectionPreviewValidator = v.object({
  assetId: v.id("assets"),
  kind: v.union(v.literal("image"), v.literal("video")),
  contentType: v.optional(v.string()),
  url: v.optional(v.string()),
  thumbUrl: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  thumbWidth: v.optional(v.number()),
  thumbHeight: v.optional(v.number()),
});

const collectionEntryValidator = v.object({
  _id: v.id("folders"),
  name: v.string(),
  description: v.optional(v.string()),
  parentFolderId: v.optional(v.id("folders")),
  // Display group and order, for the grouped stacks of a world page.
  group: v.optional(v.string()),
  sortOrder: v.optional(v.number()),
  count: v.number(),
  updatedAt: v.optional(v.number()),
  createdAt: v.optional(v.number()),
  previewAssets: v.array(collectionPreviewValidator),
});

const collectAssetsForTags = async (
  ctx: QueryCtx,
  ownerUserIds: string[],
  tagIds: Id<"tags">[],
  scan: number = COLLECTION_PREVIEW_SCAN,
) => {
  const ownerSet = new Set(ownerUserIds);
  const assetsById = new Map<Id<"assets">, Doc<"assets">>();
  for (const tagId of tagIds) {
    const links = await ctx.db
      .query("assetTags")
      .withIndex("by_tag_createdAt", (q) =>
        q.eq("tagId", tagId).gte("createdAt", 0),
      )
      .order("desc")
      .take(scan);
    const assets = await Promise.all(
      links.map(async (link) => await ctx.db.get(link.assetId)),
    );
    for (const asset of assets) {
      if (asset && asset.ownerUserId && ownerSet.has(asset.ownerUserId)) {
        assetsById.set(asset._id, asset);
      }
    }
  }
  return Array.from(assetsById.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, scan);
};

const buildCollectionPreviews = async (
  ctx: QueryCtx,
  ownerUserIds: string[],
  folder: {
    _id: Id<"folders">;
    coverAssetId?: Id<"assets">;
  },
  smartTagIds: Id<"tags">[] = [],
  scan: number = COLLECTION_PREVIEW_SCAN,
) => {
  const members =
    smartTagIds.length > 0
      ? await collectAssetsForTags(ctx, ownerUserIds, smartTagIds, scan)
      : await collectAssetsForFolder(ctx, ownerUserIds, folder._id, scan);
  // The chosen cover leads the stack. It is read directly (one read) rather
  // than hoping a deep membership scan happens to reach it.
  if (folder.coverAssetId) {
    const index = members.findIndex((asset) => asset._id === folder.coverAssetId);
    if (index > 0) {
      const [cover] = members.splice(index, 1);
      members.unshift(cover);
    } else if (index < 0) {
      const cover = await ctx.db.get(folder.coverAssetId);
      if (
        cover &&
        cover.ownerUserId &&
        ownerUserIds.some((owner) =>
          canActorAccessOwnerUserId(owner, cover.ownerUserId),
        )
      ) {
        members.unshift(cover);
      }
    }
  }
  return await Promise.all(
    members.slice(0, COLLECTION_PREVIEW_LIMIT).map(async (asset) => {
      const [url, thumbUrl] = await Promise.all([
        resolveAssetUrl(ctx, asset),
        resolveAssetThumbUrl(ctx, asset),
      ]);
      return {
        assetId: asset._id,
        kind: asset.kind,
        contentType: asset.contentType,
        url: url ?? undefined,
        thumbUrl: thumbUrl ?? undefined,
        width: asset.width,
        height: asset.height,
        thumbWidth: asset.thumbWidth,
        thumbHeight: asset.thumbHeight,
      };
    }),
  );
};

// Reads the denormalized folders.memberCount (exact; maintained by
// recountFolderMembers). The old implementation re-collected the folder's
// assets and links on every call.
const countCollectionAssets = async (
  ctx: QueryCtx,
  _ownerUserIds: string[],
  folderId: Id<"folders">,
) => {
  const folder = await ctx.db.get(folderId);
  return folder?.memberCount ?? 0;
};

/**
 * Card data for the gallery's "collections" browse view: every plain
 * collection (roots AND sub-collections; the client nests by parentFolderId)
 * with up to four preview thumbs, the chosen cover first. Counts are NOT
 * computed here — the dashboard already subscribes to folderAssetCounts.
 */
export const listCollectionSummaries = ownerQuery({
  args: {
    ownerUserId: v.string(),
  },
  returns: v.array(
    v.object({
      _id: v.id("folders"),
      name: v.string(),
      description: v.optional(v.string()),
      parentFolderId: v.optional(v.id("folders")),
      group: v.optional(v.string()),
      sortOrder: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
      createdAt: v.optional(v.number()),
      previewAssets: v.array(collectionPreviewValidator),
    }),
  ),
  handler: async (ctx: QueryCtx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const ownerUserIds = resolveUserIdCandidates(ownerUserId);

    const folders = [];
    for (const ownerCandidate of ownerUserIds) {
      const foldersForOwner = await ctx.db
        .query("folders")
        .withIndex("by_owner_normalizedName", (q) =>
          q.eq("ownerUserId", ownerCandidate).gte("normalizedName", ""),
        )
        .collect();
      folders.push(...foldersForOwner);
    }
    const collections = dedupeById(folders).filter(
      (folder) => folder.kind === undefined,
    );
    const menuFilters = [];
    for (const ownerCandidate of ownerUserIds) {
      menuFilters.push(
        ...(await ctx.db
          .query("menuFilters")
          .withIndex("by_owner_sortOrder", (q) =>
            q
              .eq("ownerUserId", ownerCandidate)
              .gte("sortOrder", Number.MIN_SAFE_INTEGER),
          )
          .collect()),
      );
    }
    const smartTagKeys = new Set(
      menuFilters
        .filter((entry) => entry.kind === "tag")
        .flatMap((entry) => entry.tagNames ?? [])
        .map(canonicalTagKey)
        .filter((key) => key.length > 0),
    );
    const tagIdsByName = await findTagIdsByCanonicalKeys(ctx, smartTagKeys);
    const previewScan = previewScanForCount(collections.length);

    return await Promise.all(
      collections.map(async (folder) => {
        const smartTagIds =
          tagIdsByName.get(canonicalTagKey(folder.name)) ?? [];
        const previewAssets = await buildCollectionPreviews(
          ctx,
          ownerUserIds,
          folder,
          smartTagIds,
          previewScan,
        );
        return {
          _id: folder._id,
          name: folder.name,
          description: folder.description,
          parentFolderId: folder.parentFolderId,
          group: folder.group,
          sortOrder: folder.sortOrder,
          updatedAt: folder.updatedAt,
          createdAt: folder.createdAt,
          previewAssets,
        };
      }),
    );
  },
});

/**
 * First-class collection entries shown inside a parent collection. This is
 * deliberately parent-scoped (rather than reusing the all-collections query)
 * so opening a collection reads only its immediate children via `by_parent`.
 */
export const listChildCollectionEntries = ownerQuery({
  args: {
    ownerUserId: v.string(),
    parentFolderId: v.id("folders"),
  },
  returns: v.array(collectionEntryValidator),
  handler: async (ctx: QueryCtx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const parent = await ctx.db.get(args.parentFolderId);
    if (!parent) {
      throw new ConvexError("Parent collection not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, parent.ownerUserId)) {
      throw new ConvexError("Parent collection does not belong to this user.");
    }
    if (parent.kind !== undefined) {
      throw new ConvexError("Only plain collections can contain sub-collections.");
    }

    const ownerUserIds = resolveUserIdCandidates(ownerUserId);
    const children = await ctx.db
      .query("folders")
      .withIndex("by_parent", (q) =>
        q.eq("parentFolderId", args.parentFolderId),
      )
      .collect();
    const accessibleChildren = children.filter(
      (folder) =>
        folder.kind === undefined &&
        canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId),
    );

    // Grouped children lead, group by group (lib/collection-groups); with no
    // group set this is the section-then-name order it always was.
    return await Promise.all(
      orderChildCollections(accessibleChildren)
        .map(async (folder) => {
          const [count, previewAssets] = await Promise.all([
            countCollectionAssets(ctx, ownerUserIds, folder._id),
            buildCollectionPreviews(ctx, ownerUserIds, folder),
          ]);
          return {
            _id: folder._id,
            name: folder.name,
            description: folder.description,
            parentFolderId: folder.parentFolderId,
            group: folder.group,
            sortOrder: folder.sortOrder,
            count,
            updatedAt: folder.updatedAt,
            createdAt: folder.createdAt,
            previewAssets,
          };
        }),
    );
  },
});

// Every folder an asset could count as "inside" when the target is a
// container rather than a leaf collection:
//   world    — a plain root collection's direct children ("Characters", …),
//              which the public set read already folds in as chapters.
const containerMemberFolderIds = async (
  ctx: QueryCtx | MutationCtx,
  folder: Doc<"folders">,
): Promise<Set<string>> => {
  const ids = new Set<string>();
  if (folder.kind === undefined) {
    const children = await ctx.db
      .query("folders")
      .withIndex("by_parent", (q) => q.eq("parentFolderId", folder._id))
      .collect();
    for (const child of children) ids.add(child._id);
  }
  return ids;
};

// Set or clear the MASTER option (cover asset) of a collection — the
// thumbnail used when the collection is shown as a stack (a set of
// similar options), and the card image when it is published as a world.
// The asset must actually be inside, via the primary folderId, an
// assetFolders link, or — for a container — one of its member folders.
export const setFolderCover = ownerMutation({
  args: {
    ownerUserId: v.string(),
    folderId: v.id("folders"),
    assetId: v.union(v.id("assets"), v.null()),
  },
  returns: v.object({ coverAssetId: v.union(v.id("assets"), v.null()) }),
  handler: async (ctx, args) => {
    const ownerUserId = args.ownerUserId.trim();
    if (!ownerUserId) {
      throw new ConvexError("ownerUserId is required.");
    }
    const folder = await ctx.db.get(args.folderId);
    if (!folder) {
      throw new ConvexError("Folder not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, folder.ownerUserId)) {
      throw new ConvexError("Folder does not belong to this user.");
    }

    if (args.assetId === null) {
      await ctx.db.patch(folder._id, {
        coverAssetId: undefined,
        updatedAt: Date.now(),
      });
      return { coverAssetId: null };
    }

    const asset = await ctx.db.get(args.assetId);
    if (!asset) {
      throw new ConvexError("Asset not found.");
    }
    if (!canActorAccessOwnerUserId(ownerUserId, asset.ownerUserId)) {
      throw new ConvexError("Asset does not belong to this user.");
    }
    let isMember = asset.folderId === args.folderId;
    if (!isMember) {
      const link = await ctx.db
        .query("assetFolders")
        .withIndex("by_asset_folder", (q) =>
          q.eq("assetId", asset._id).eq("folderId", args.folderId),
        )
        .unique();
      isMember = Boolean(link);
    }
    if (!isMember) {
      const memberFolderIds = await containerMemberFolderIds(ctx, folder);
      if (memberFolderIds.size > 0) {
        isMember = Boolean(asset.folderId && memberFolderIds.has(asset.folderId));
        if (!isMember) {
          const links = await ctx.db
            .query("assetFolders")
            .withIndex("by_asset", (q) => q.eq("assetId", asset._id))
            .collect();
          isMember = links.some((link) => memberFolderIds.has(link.folderId));
        }
      }
    }
    if (!isMember) {
      throw new ConvexError("Asset is not in this collection.");
    }

    await ctx.db.patch(folder._id, {
      coverAssetId: asset._id,
      updatedAt: Date.now(),
    });
    return { coverAssetId: asset._id };
  },
});

// Maintenance: folders created before `normalizedName` existed are invisible
// to every by_owner_normalizedName listing (undefined sorts before ""). Run
// once via CLI after deploy, safe to re-run:
//   bunx convex run folders:backfillNormalizedNames '{"dryRun":false}'
export const backfillNormalizedNames = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  returns: v.object({
    scanned: v.number(),
    missing: v.number(),
    patched: v.number(),
  }),
  handler: async (ctx, args) => {
    const folders = await ctx.db.query("folders").collect();
    let missing = 0;
    let patched = 0;
    for (const folder of folders) {
      if (folder.normalizedName !== undefined) continue;
      missing += 1;
      if (args.dryRun === true) continue;
      await ctx.db.patch(folder._id, {
        normalizedName: scopedNormalizedName(folder.name, folder.parentFolderId),
      });
      patched += 1;
    }
    return { scanned: folders.length, missing, patched };
  },
});

// Backfill/repair for folders.memberCount (see recountFolderMembers). Safe to
// re-run any time:
//   bunx convex run folders:recountAllFolderMembers '{}'
export const recountAllFolderMembers = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), batchSize: v.optional(v.number()) },
  returns: v.object({
    scanned: v.number(),
    patched: v.number(),
    isDone: v.boolean(),
    continueCursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.min(Math.max(1, args.batchSize ?? 40), 200);
    const page = await ctx.db.query("folders").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
    });
    let patched = 0;
    for (const folder of page.page) {
      const links = await ctx.db
        .query("assetFolders")
        .withIndex("by_folder_createdAt", (q) =>
          q.eq("folderId", folder._id).gte("createdAt", 0),
        )
        .collect();
      const memberCount = new Set(
        links
          .filter((link) => !link.excludedFromCount)
          .map((link) => link.assetId),
      ).size;
      if (folder.memberCount !== memberCount) {
        await ctx.db.patch(folder._id, { memberCount });
        patched += 1;
      }
    }
    return {
      scanned: page.page.length,
      patched,
      isDone: page.isDone,
      continueCursor: page.isDone ? null : page.continueCursor,
    };
  },
});

// Paginated backfill for assetFolders.excludedFromCount (archived assets and
// hidden skill examples). Run to completion before recountAllFolderMembers.
export const syncFolderCountFlagsPage = internalMutation({
  args: {
    ownerUserId: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
    batchSize: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    patchedLinks: v.number(),
    touchedFolders: v.number(),
    isDone: v.boolean(),
    continueCursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const batchSize = Math.min(Math.max(1, args.batchSize ?? 150), 250);
    const isArchived = await archivedAssetLookup(ctx, args.ownerUserId);
    const page = await ctx.db.query("assets").paginate({
      cursor: args.cursor ?? null,
      numItems: batchSize,
      maximumBytesRead: 2_000_000,
    });
    const touched = new Set<Id<"folders">>();
    let patchedLinks = 0;
    for (const asset of page.page) {
      const excluded = isHiddenSkillExampleAsset(asset) || await isArchived(asset._id);
      const changed = await syncAssetFolderCountFlags(ctx, asset._id, excluded);
      patchedLinks += changed.length;
      for (const folderId of changed) touched.add(folderId);
    }
    return {
      scanned: page.page.length,
      patchedLinks,
      touchedFolders: touched.size,
      isDone: page.isDone,
      continueCursor: page.isDone ? null : page.continueCursor,
    };
  },
});
