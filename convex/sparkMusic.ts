import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { signedOwnerAction as ownerAction, signedOwnerMutation as ownerMutation, signedOwnerQuery as ownerQuery } from "./actor";
import { resolveUserIdCandidates } from "./authz";
import { sparkComboFields, sparkPhotoFields, sparkSongFields, sparkTrackFields } from "./sparkCardValidators";
import { backdropPhoto, findCard } from "./sparkCards";
import { UNKNOWN_SONG, isSpotifyId, parseSpotifyTracks, spotifyUri, spotifyUrl } from "../lib/spark-music";

// The music side of Spark Cards (/cards): Michael's pool of Spotify songs, and
// the words + picture + song trios he saved. Every public function is
// signedOwner*. Spotify's public oEmbed gives the title and cover, no key needed.

const PASTE_LIMIT = 20_000;
const SONGS_PER_PASTE = 100;
const NOTE_LIMIT = 500;
const COMBO_LIMIT = 200;
const OEMBED_TIMEOUT_MS = 6000;
const OEMBED_AT_ONCE = 8;

const tidyNote = (note: string | undefined) => {
  const text = note?.trim();
  if (text && text.length > NOTE_LIMIT) throw new ConvexError(`A note can be at most ${NOTE_LIMIT} characters.`);
  return text || undefined;
};

/** An owner id is stored as "telegram:<id>" or "<id>"; read both spellings. */
const findTrack = async (ctx: QueryCtx | MutationCtx, owner: string, spotifyId: string) => {
  for (const spelling of resolveUserIdCandidates(owner)) {
    const track = await ctx.db.query("sparkTracks").withIndex("by_owner_spotifyId", (q) => q.eq("ownerUserId", spelling).eq("spotifyId", spotifyId)).unique();
    if (track) return track;
  }
  return null;
};

const recentCombos = async (ctx: QueryCtx | MutationCtx, owner: string) => {
  const rows = await Promise.all(resolveUserIdCandidates(owner).map((spelling) =>
    ctx.db.query("sparkCombos").withIndex("by_owner_createdAt", (q) => q.eq("ownerUserId", spelling)).order("desc").take(COMBO_LIMIT)));
  return rows.flat().sort((a, b) => b.createdAt - a.createdAt).slice(0, COMBO_LIMIT);
};

/* ── Songs ── */

export const listTracks = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(v.object(sparkTrackFields)),
  handler: async (ctx, args) => {
    const rows = await Promise.all(resolveUserIdCandidates(args.ownerUserId).map((spelling) =>
      ctx.db.query("sparkTracks").withIndex("by_owner", (q) => q.eq("ownerUserId", spelling)).collect()));
    return rows.flat().sort((a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime)
      .map(({ _id, _creationTime, ownerUserId: _owner, ...track }) => track);
  },
});

/** Which of these songs are already here with their real title, so Spotify is not asked again. */
export const namedTracks = internalQuery({
  args: { ownerUserId: v.string(), spotifyIds: v.array(v.string()) },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const tracks = await Promise.all(args.spotifyIds.map((id) => findTrack(ctx, args.ownerUserId, id)));
    return tracks.flatMap((track) => (track && track.title !== UNKNOWN_SONG ? [track.spotifyId] : []));
  },
});

const foundSong = v.object({ spotifyId: v.string(), title: v.optional(v.string()), artist: v.optional(v.string()), coverUrl: v.optional(v.string()) });

/** A song already here keeps its own note and title; only what is missing gets filled in. */
export const upsertTracks = internalMutation({
  args: { ownerUserId: v.string(), songs: v.array(foundSong), note: v.optional(v.string()) },
  returns: v.object({ added: v.number(), existing: v.number() }),
  handler: async (ctx, args) => {
    const now = Date.now();
    let added = 0;
    for (const { spotifyId, ...found } of args.songs) {
      const track = await findTrack(ctx, args.ownerUserId, spotifyId);
      if (!track) {
        await ctx.db.insert("sparkTracks", {
          ownerUserId: args.ownerUserId, spotifyId, spotifyUri: spotifyUri(spotifyId), spotifyUrl: spotifyUrl(spotifyId),
          title: found.title ?? UNKNOWN_SONG, artist: found.artist, coverUrl: found.coverUrl, note: args.note, createdAt: now, updatedAt: now,
        });
        added += 1;
        continue;
      }
      const missing: Partial<Doc<"sparkTracks">> = {};
      if (track.title === UNKNOWN_SONG && found.title) missing.title = found.title;
      if (!track.artist && found.artist) missing.artist = found.artist;
      if (!track.coverUrl && found.coverUrl) missing.coverUrl = found.coverUrl;
      if (!track.note && args.note) missing.note = args.note;
      if (Object.keys(missing).length) await ctx.db.patch(track._id, { ...missing, updatedAt: now });
    }
    return { added, existing: args.songs.length - added };
  },
});

const words = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** Title and cover. "gone" when Spotify says there is no such song; nothing when it did not answer. */
const askSpotify = async (spotifyId: string): Promise<{ title?: string; artist?: string; coverUrl?: string } | "gone"> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OEMBED_TIMEOUT_MS);
  try {
    const response = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl(spotifyId))}`, { signal: controller.signal });
    if (response.status === 404) return "gone";
    if (!response.ok) return {};
    const data = await response.json() as Record<string, unknown>;
    const cover = words(data.thumbnail_url);
    return { title: words(data.title), artist: words(data.author_name), coverUrl: cover?.startsWith("https://") ? cover : undefined };
  } catch {
    return {};
  } finally {
    clearTimeout(timer);
  }
};

/** Any pasted text with Spotify song links in it. `invalid` counts links that are not a song, or that Spotify does not know. */
export const importTracks = ownerAction({
  args: { ownerUserId: v.string(), text: v.string(), note: v.optional(v.string()) },
  returns: v.object({ added: v.number(), existing: v.number(), invalid: v.number() }),
  handler: async (ctx, args): Promise<{ added: number; existing: number; invalid: number }> => {
    if (args.text.length > PASTE_LIMIT) throw new ConvexError("That is too much text. Paste only the song links.");
    const note = tidyNote(args.note);
    const { ids, invalid } = parseSpotifyTracks(args.text);
    if (ids.length > SONGS_PER_PASTE) throw new ConvexError(`Paste at most ${SONGS_PER_PASTE} songs at a time.`);
    if (!ids.length) return { added: 0, existing: 0, invalid };

    const { ownerUserId } = args;
    const named = new Set<string>(await ctx.runQuery(internal.sparkMusic.namedTracks, { ownerUserId, spotifyIds: ids }));
    const songs: { spotifyId: string; title?: string; artist?: string; coverUrl?: string }[] = [];
    let gone = 0;
    for (let at = 0; at < ids.length; at += OEMBED_AT_ONCE) {
      const batch = ids.slice(at, at + OEMBED_AT_ONCE);
      const answers = await Promise.all(batch.map((id) => (named.has(id) ? {} : askSpotify(id))));
      answers.forEach((answer, index) => {
        if (answer === "gone") gone += 1;
        else songs.push({ spotifyId: batch[index], ...answer });
      });
    }
    const saved: { added: number; existing: number } = await ctx.runMutation(internal.sparkMusic.upsertTracks, { ownerUserId, songs, note });
    return { ...saved, invalid: invalid + gone };
  },
});

/** An empty note removes it. */
export const updateTrackNote = ownerMutation({
  args: { ownerUserId: v.string(), spotifyId: v.string(), note: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const track = await findTrack(ctx, args.ownerUserId, args.spotifyId);
    if (!track) throw new ConvexError("Song not found.");
    const note = tidyNote(args.note);
    if (track.note !== note) await ctx.db.patch(track._id, { note, updatedAt: Date.now() });
    return null;
  },
});

/** Saved combos with this song stay, and can still play it. */
export const removeTrack = ownerMutation({
  args: { ownerUserId: v.string(), spotifyId: v.string() },
  returns: v.object({ removed: v.boolean() }),
  handler: async (ctx, args) => {
    const track = await findTrack(ctx, args.ownerUserId, args.spotifyId);
    if (track) await ctx.db.delete(track._id);
    return { removed: track !== null };
  },
});

/* ── Combos ── */

const findOwnAsset = async (ctx: QueryCtx | MutationCtx, owner: string, assetId: string) => {
  const id = ctx.db.normalizeId("assets", assetId);
  const asset = id && await ctx.db.get(id);
  return asset && asset.ownerUserId && resolveUserIdCandidates(owner).includes(asset.ownerUserId) ? asset : null;
};

/** Newest first, each with its picture and song. The words are already on the page, found by cardKey. */
export const listCombos = ownerQuery({
  args: { ownerUserId: v.string() },
  returns: v.array(v.object({
    comboId: v.id("sparkCombos"), cardKey: sparkComboFields.cardKey, note: sparkComboFields.note, createdAt: sparkComboFields.createdAt,
    photo: v.union(v.null(), v.object(sparkPhotoFields)),
    song: v.union(v.null(), v.object(sparkSongFields)),
  })),
  handler: async (ctx, args) => {
    const combos = await recentCombos(ctx, args.ownerUserId);
    return await Promise.all(combos.map(async (combo) => {
      const [asset, track] = await Promise.all([
        combo.assetId ? findOwnAsset(ctx, args.ownerUserId, combo.assetId) : null,
        combo.spotifyId ? findTrack(ctx, args.ownerUserId, combo.spotifyId) : null,
      ]);
      const photo = asset && await backdropPhoto(ctx, asset);
      return {
        comboId: combo._id, cardKey: combo.cardKey, note: combo.note, createdAt: combo.createdAt,
        photo: photo && { ...photo, weight: 1, badge: "SAVED COMBO" },
        song: combo.spotifyId ? {
          spotifyId: combo.spotifyId, spotifyUri: spotifyUri(combo.spotifyId), spotifyUrl: spotifyUrl(combo.spotifyId),
          title: track?.title ?? UNKNOWN_SONG, artist: track?.artist, coverUrl: track?.coverUrl,
        } : null,
      };
    }));
  },
});

/** The same trio is kept once: saving it again returns the one already there. */
export const saveCombo = ownerMutation({
  args: {
    ownerUserId: v.string(), cardKey: sparkComboFields.cardKey, assetId: sparkComboFields.assetId,
    spotifyId: sparkComboFields.spotifyId, note: sparkComboFields.note,
  },
  returns: v.object({ comboId: v.id("sparkCombos"), created: v.boolean() }),
  handler: async (ctx, args) => {
    const { ownerUserId, cardKey, assetId, spotifyId } = args;
    const note = tidyNote(args.note);
    if (!assetId && !spotifyId) throw new ConvexError("A combo needs a picture or a song next to the words.");
    if (spotifyId && !isSpotifyId(spotifyId)) throw new ConvexError("That is not a Spotify song.");
    if (!await findCard(ctx, ownerUserId, cardKey)) throw new ConvexError("Card not found.");
    if (assetId && !await findOwnAsset(ctx, ownerUserId, assetId)) throw new ConvexError("Picture not found.");
    const same = (await recentCombos(ctx, ownerUserId)).find((combo) => combo.cardKey === cardKey && combo.assetId === assetId && combo.spotifyId === spotifyId);
    if (same) {
      if (note && note !== same.note) await ctx.db.patch(same._id, { note });
      return { comboId: same._id, created: false };
    }
    return { comboId: await ctx.db.insert("sparkCombos", { ownerUserId, cardKey, assetId, spotifyId, note, createdAt: Date.now() }), created: true };
  },
});

export const removeCombo = ownerMutation({
  args: { ownerUserId: v.string(), comboId: v.id("sparkCombos") },
  returns: v.object({ removed: v.boolean() }),
  handler: async (ctx, args) => {
    const combo = await ctx.db.get(args.comboId);
    if (!combo) return { removed: false };
    if (!resolveUserIdCandidates(args.ownerUserId).includes(combo.ownerUserId)) throw new ConvexError("Combo not found.");
    await ctx.db.delete(combo._id);
    return { removed: true };
  },
});
