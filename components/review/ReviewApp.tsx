"use client";

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConvexProvider, ConvexReactClient, useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  LIST_COLORS, LIST_KEYS, SECTION_LABEL, SECTION_SINGULAR, downloadFrames, copyText, emptyLists, isTyping, kindShows, plural, readLists,
  readViewState, reviewBase, reviewRoundLabels, slugOf, thumbAtLeast, writeLists, writeViewState,
  type FeedbackFilter, type FrameKind, type GridSize, type ListKey, type Lists, type ReviewFeedback, type ReviewFolder, type ReviewItem,
  type ReviewPage, type ReviewSection, type ReviewVersion, type Verdict, type ViewState,
} from "@/lib/review-client";
import { reviewTheme } from "@/lib/review-theme";
import { MAIN_CAST, characterNav } from "@/lib/review-characters";
import { Grid, type GridGroup, type StyleMark, type TileAction, type TileMark } from "./Grid";
import { AccountMenu, FRAMES_DRAG, FeedbackButton, FilterMenu, HelpMenu, ReviewBar, RoundMenu, SizeSwitch, StylePicker, type AreaGroup, type StyleChip, type WallTile } from "./Chrome";
import { ChevronLeft, Plus } from "./icons";
import { NextDoor, PlaceRow, PlacesExtra, usePlaces } from "./Places";
import { LivingWall } from "./Covers";
import { ReviewRecipe } from "./Recipe";
import { BulkBar } from "./BulkBar";
import { Bell } from "./Bell";
import type { Person } from "./people";
import type { LightboxVerdict } from "./Lightbox";
import type { Audience } from "./OwnerTools";
import { StyleTalkContext, type StyleTalkInfo } from "./StyleTalk";
import { Tour, markTourSeen, tourSeen, type TourStep } from "./Tour";
import { BookPdf } from "./BookPdf";
import {
  FANTASY_FACET_LABEL,
  buildFantasyWorlds,
  fantasyFacetOf,
  fantasyFolderLabel,
  fantasyIndexLabel,
  fantasyLayersLine,
  fantasyWorldNameOf,
} from "./FantasiesStudio";

// The review page's client app. The server hands it the first round and the
// feedback (so the first paint has every frame); from then on it subscribes
// live through its own Convex client, whose identity comes from
// `${base}/api/auth/token`. Folder, style and filter changes are local and
// instant: every index is built once per round.

const Lightbox = lazy(() => import("./Lightbox"));
// The style book (?mode=styles) loads only when shown; a link to it still renders on the server.
// Michael's tools load only for him (never for a director, never in "view as director").
const OwnerStrip = lazy(() => import("./OwnerTools").then((module) => ({ default: module.OwnerStrip })));
const FeedbackPanel = lazy(() => import("./OwnerTools").then((module) => ({ default: module.FeedbackPanel })));
const BulkOwnerTools = lazy(() => import("./OwnerTools").then((module) => ({ default: module.BulkOwnerTools })));
const RemoveStyleDialog = lazy(() => import("./OwnerTools").then((module) => ({ default: module.RemoveStyleDialog })));
const ListsDock = lazy(() => import("./OwnerTools").then((module) => ({ default: module.ListsDock })));
// The art director's organising tools: new location, new style, add frames.
const NewFolderDialog = lazy(() => import("./ArtDirector").then((module) => ({ default: module.NewFolderDialog })));
const NewStyleDialog = lazy(() => import("./ArtDirector").then((module) => ({ default: module.NewStyleDialog })));
const AddFramesDialog = lazy(() => import("./ArtDirector").then((module) => ({ default: module.AddFramesDialog })));

type Args = { versionId?: Id<"reviewVersions">; draft?: boolean; asDirector?: boolean };

type Props = {
  slug: string;
  initialPage: ReviewPage;
  initialArgs: Args;
  initialFeedback: ReviewFeedback | null;
  initialToken: string | null;
  initialSearch: string;
  convexUrl: string;
  isDev: boolean;
};

export function ReviewApp(props: Props) {
  const [client] = useState(() => {
    const instance = new ConvexReactClient(props.convexUrl, { unsavedChangesWarning: false });
    if (typeof window !== "undefined") {
      let first = props.initialToken;
      instance.setAuth(async ({ forceRefreshToken }) => {
        if (first && !forceRefreshToken) {
          const token = first;
          first = null;
          return token;
        }
        first = null;
        // Only a 401 means signed out. A server that did not answer is asked
        // again, or a slow minute would close the review on its reader.
        for (const wait of [0, 600, 2000, 5000]) {
          if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
          try {
            const response = await fetch(`${reviewBase()}/api/auth/token`, { cache: "no-store", credentials: "same-origin" });
            if (response.status === 401) return null;
            if (!response.ok) continue;
            const data = (await response.json()) as { token?: string | null };
            return data.token ?? null;
          } catch {
            // No connection; try again.
          }
        }
        return null;
      });
    }
    return instance;
  });
  return (
    <ConvexProvider client={client}>
      <Review {...props} />
    </ConvexProvider>
  );
}

// ------------------------------------------------------------ helpers

// The style picker, headings, recipes and votes: off since 25 Dec 2026.
const STYLES_ON: boolean = false;
const SECTIONS: ReviewSection[] = ["locations", "characters", "scenes", "fantasies"];
const SECTION_ORDER: Record<ReviewSection, number> = { locations: 0, characters: 1, scenes: 2, fantasies: 3 };
const EMPTY_FEEDBACK: ReviewFeedback = { people: [], verdicts: [], styleVerdicts: [], comments: [], styleComments: [], reviewers: [], openSignIn: undefined };
const FILTER_KEYS: FeedbackFilter[] = ["all", "liked", "disliked", "commented", "todo", "new", "feedback", "archived", "approved", "waiting"];

const errorText = (error: unknown) =>
  error instanceof Error ? error.message.replace(/^[\s\S]*ConvexError: /, "").replace(/\s+at [\s\S]*$/, "") : "That did not work.";

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function buildIndex(page: ReviewPage) {
  const styleOrder = new Map(page.styles.map((row, position) => [row.id as string, position]));
  const styleBySlug = new Map(page.styles.map((row) => [slugOf(row.label), row]));
  const folders = [...page.folders].sort((a, b) => SECTION_ORDER[a.section] - SECTION_ORDER[b.section] || a.order - b.order);
  const folderById = new Map(folders.map((row) => [row.id as string, row]));
  const itemsByFolder = new Map<string, ReviewItem[]>();
  for (const item of page.items) {
    const list = itemsByFolder.get(item.folderId) ?? [];
    list.push(item);
    itemsByFolder.set(item.folderId, list);
  }
  const rank = (item: ReviewItem) => styleOrder.get(item.styleId ?? "") ?? 999;
  for (const list of itemsByFolder.values()) list.sort((a, b) => rank(a) - rank(b) || a.order - b.order);
  const sectionCounts: Record<ReviewSection, number> = { locations: 0, characters: 0, scenes: 0, fantasies: 0 };
  const folderCounts = new Map<string, number>();
  const areas: Record<ReviewSection, AreaGroup[]> = { locations: [], characters: [], scenes: [], fantasies: [] };
  for (const folder of folders) {
    const count = itemsByFolder.get(folder.id)?.length ?? 0;
    folderCounts.set(folder.id, count);
    sectionCounts[folder.section] += count;
    const groups = areas[folder.section];
    // Locations read as one list in script order; characters keep their groups.
    const area = folder.section === "locations" ? "" : folder.area ?? "";
    let group = groups.find((row) => row.area === area);
    if (!group) {
      group = { area, folders: [] };
      groups.push(group);
    }
    group.folders.push(folder);
  }
  const sections = SECTIONS.filter((section) => folders.some((row) => row.section === section));
  if (sections.length === 0) sections.push("locations");
  const byCode = new Map(page.items.map((item) => [item.code, item]));
  const byAsset = new Map(page.items.map((item) => [item.assetId as string, item]));
  // Styles with frames in this round, so empty ones stay out of the carousel.
  const roundStyleCounts = new Map<string, number>();
  for (const item of page.items) if (item.styleId) roundStyleCounts.set(item.styleId, (roundStyleCounts.get(item.styleId) ?? 0) + 1);
  const roundStyles = new Set(roundStyleCounts.keys());
  return { styleOrder, styleBySlug, folders, folderById, itemsByFolder, sectionCounts, folderCounts, areas, sections, byCode, byAsset, roundStyles, roundStyleCounts };
}

// Where the page opens in a section: the folder with the most frames in the
// round (CASSANDRA: School), not the first in script order.
function landingFolder(index: ReturnType<typeof buildIndex>, section: ReviewSection) {
  if (section === "characters") return undefined;
  let best: (typeof index.folders)[number] | undefined;
  let bestCount = 0;
  for (const row of index.folders) {
    if (row.section !== section) continue;
    const count = index.folderCounts.get(row.id) ?? 0;
    if (count > bestCount) { best = row; bestCount = count; }
  }
  return best;
}

function initialView(search: string, page: ReviewPage): ViewState {
  const index = buildIndex(page);
  const parsed = readViewState(search, "m");
  const section =
    parsed.section && index.sections.includes(parsed.section)
      ? parsed.section
      : index.sections.find((value) => index.sectionCounts[value] > 0) ?? index.sections[0]!;
  const inSection = index.folders.filter((row) => row.section === section);
  const firstFull = landingFolder(index, section);
  // Styles is the default; Fantasies opens world by world (Michael, 15 Dec 2026).
  const mode = parsed.mode ?? (section === "fantasies" ? "folders" : "styles");
  let folder = parsed.folder;
  // Keep old links useful after the last sheet leaves a character folder.
  // An explicit All or Discarded request still opens that view.
  const requested = inSection.find((row) => row.slug === folder);
  const retired = section === "characters" && folder && folder !== MAIN_CAST && parsed.filter !== "archived"
    && (!requested || !index.itemsByFolder.get(requested.id)?.some((item) => !item.archived));
  if (section === "characters" && (folder === MAIN_CAST || retired)) folder = MAIN_CAST;
  else if (folder === undefined) folder = "";
  else if (folder && !inSection.some((row) => row.slug === folder)) folder = section === "fantasies" ? "" : firstFull?.slug ?? "";
  const world = section === "fantasies" ? (parsed.world ?? "") : "";
  const style = !retired && parsed.style && index.styleBySlug.has(parsed.style) ? parsed.style : "";
  return {
    section,
    folder,
    world,
    style,
    filter: parsed.filter ?? "all",
    projectWide: parsed.projectWide,
    size: parsed.size,
    round: parsed.round ?? "",
    open: parsed.open && index.byCode.has(parsed.open) ? parsed.open : "",
    mode,
    kind: parsed.kind ?? "all",
  };
}

const SIZE_STEPS: GridSize[] = ["s", "m", "l"];

type Flash = { key: string; x: number; y: number; label: string; tone: "like" | "dislike" | "list" | "plain"; color?: string };
type Toast = { key: number; text: string; error?: boolean; action?: { label: string; run: () => void } };
// The art director's open dialog: a new folder, a new style, or adding frames.
type ArtDialog = { kind: "folder" } | { kind: "style" } | { kind: "add"; styleId?: string; files?: File[] };
type Pending = Map<string, { verdict: Verdict | null; seq: number }>;
type FeedbackRow = ReviewFeedback["verdicts"][number];

// ------------------------------------------------------------ the page

function Review({ slug, initialPage, initialArgs, initialFeedback, initialSearch, isDev }: Props) {
  // ---------------------------------------------------------- data
  const [args, setArgs] = useState<Args>(initialArgs);
  const argsKey = `${args.versionId ?? ""}|${args.draft ? 1 : 0}|${args.asDirector ? 1 : 0}`;
  const queryArgs = useMemo(
    () => ({
      slug,
      ...(args.versionId ? { versionId: args.versionId } : {}),
      ...(args.draft ? { draft: true } : {}),
      ...(args.asDirector ? { asDirector: true } : {}),
    }),
    [slug, args.versionId, args.draft, args.asDirector],
  );
  const live = useQuery(api.review.page, queryArgs);
  const livePage = live && !("denied" in live) ? live : undefined;
  const [held, setHeld] = useState(() => ({ page: initialPage, key: argsKey }));
  if (livePage && (livePage !== held.page || held.key !== argsKey)) setHeld({ page: livePage, key: argsKey });
  const roundPage = livePage ?? held.page;
  const page = useMemo(() => {
    const versions = reviewRoundLabels(roundPage.versions);
    return versions === roundPage.versions ? roundPage : { ...roundPage, versions };
  }, [roundPage]);
  const loadingRound = !livePage && held.key !== argsKey;
  const lostAccess = live === null || (live !== undefined && "denied" in live);

  const liveFeedback = useQuery(api.review.feedback, { slug });
  const feedback = (liveFeedback === undefined ? initialFeedback : liveFeedback) ?? EMPTY_FEEDBACK;

  const viewer = page.viewer;
  const isOwner = viewer.role === "owner";
  const isPreview = Boolean(viewer.preview);
  const canVote = viewer.role !== "viewer";
  const myKey = viewer.key ?? viewer.email ?? "owner";
  const viewerName = viewer.name ?? viewer.email?.split("@")[0] ?? "You";

  const index = useMemo(() => buildIndex(page), [page]);
  const shownVersion = page.versions.find((row) => row.id === page.versionId);
  const currentVersion = page.versions.find((row) => row.isCurrent);

  // ---------------------------------------------------------- people
  const people = useMemo(() => new Map<string, Person>(feedback.people.map((row) => [row.who, row])), [feedback.people]);
  const me = feedback.people.find((row) => row.isYou);
  // Who the review is for, in plain words ("Alejandro").
  const audience = useMemo<Audience>(() => {
    const reviewers = feedback.people.filter((row) => row.role !== "owner" && row.role !== "agent");
    const lead = reviewers.find((row) => row.role === "director") ?? reviewers[0];
    return { name: lead ? firstName(lead.name) : "the director", plural: false };
  }, [feedback.people]);

  // ---------------------------------------------------------- feedback
  const seenAt = page.project.feedbackSeenAt ?? 0;
  const fb = useMemo(() => {
    const mine = new Map<string, Verdict>();
    // Reviewers' verdicts (director / viewer roles only): what the owner's filters count.
    const theirs = new Map<string, FeedbackRow[]>();
    // Everyone whose face shows on the frame: reviewers, plus your own.
    const faces = new Map<string, FeedbackRow[]>();
    const fresh = new Set<string>();
    for (const row of feedback.verdicts) {
      const own = row.email === myKey;
      if (own) mine.set(row.assetId, row.verdict);
      const reviewer = row.role !== "owner";
      if (reviewer && !own) {
        const list = theirs.get(row.assetId) ?? [];
        list.push(row);
        theirs.set(row.assetId, list);
        if (isOwner && row.updatedAt > seenAt) fresh.add(row.assetId);
      }
      if (reviewer || own) {
        const list = faces.get(row.assetId) ?? [];
        list.push(row);
        faces.set(row.assetId, list);
      }
    }
    const comments = new Map(feedback.comments.map((row) => [row.assetId as string, row]));
    if (isOwner) for (const row of feedback.comments) if (!row.lastByOwner && row.lastAt > seenAt) fresh.add(row.assetId);
    return { mine, theirs, faces, comments, fresh };
  }, [feedback, myKey, isOwner, seenAt]);

  const [pending, setPending] = useState<Pending>(() => new Map());
  const mineOf = useCallback(
    (assetId: string) => {
      const override = pending.get(assetId);
      return override ? override.verdict ?? undefined : fb.mine.get(assetId);
    },
    [pending, fb],
  );

  // ---------------------------------------------------------- archive (owner, D)
  // Drops leave the active grid immediately and remain in this project's archive.
  const [archivedOverride, setArchivedOverride] = useState<Map<string, boolean>>(() => new Map());
  const isArchived = useCallback(
    (assetId: string) => isOwner && (archivedOverride.get(assetId) ?? Boolean(index.byAsset.get(assetId)?.archived)),
    [isOwner, archivedOverride, index],
  );
  const characters = useMemo(
    () => characterNav(index.folders, index.itemsByFolder, isArchived),
    [index, isArchived],
  );
  const { sectionCounts, folderCounts } = useMemo(() => {
    const sectionCounts = { ...index.sectionCounts };
    const folderCounts = new Map(index.folderCounts);
    for (const item of page.items) {
      if (!isArchived(item.assetId)) continue;
      const folder = index.folderById.get(item.folderId);
      if (folder) sectionCounts[folder.section] -= 1;
      folderCounts.set(item.folderId, (folderCounts.get(item.folderId) ?? 1) - 1);
    }
    sectionCounts.characters = characters.total;
    return { sectionCounts, folderCounts };
  }, [index, characters.total, page.items, isArchived]);

  // ---------------------------------------------------------- approve (owner, 1)
  const draftId = isOwner && shownVersion?.isDraft ? shownVersion.id : undefined;
  const approving = Boolean(draftId);
  const [approvedOverride, setApprovedOverride] = useState<Map<string, boolean>>(() => new Map());
  const isApproved = useCallback(
    (assetId: string) => approving && !isArchived(assetId) && (approvedOverride.get(assetId) ?? index.byAsset.get(assetId)?.held === false),
    [approving, isArchived, approvedOverride, index],
  );

  // ---------------------------------------------------------- owner lists (keys 3–9)
  const [lists, setLists] = useState<Lists>(emptyLists);
  const [viewingList, setViewingList] = useState<ListKey | null>(null);
  useEffect(() => {
    if (!isOwner) return;
    // Read after the first paint, so the server render and the browser agree.
    const handle = window.requestAnimationFrame(() => setLists(readLists(slug)));
    return () => window.cancelAnimationFrame(handle);
  }, [isOwner, slug]);
  const listsOf = useMemo(() => {
    const map = new Map<string, string>();
    if (!isOwner) return map;
    for (const key of LIST_KEYS) for (const id of lists.items[key]) map.set(id, (map.get(id) ?? "") + key);
    return map;
  }, [lists, isOwner]);

  const marks = useMemo(() => {
    const map = new Map<string, TileMark>();
    for (const item of page.items) {
      const id = item.assetId as string;
      const mine = mineOf(id);
      let verdict: Verdict | undefined = mine;
      if (isOwner) {
        const rows = fb.theirs.get(id) ?? [];
        const likes = rows.filter((row) => row.verdict === "like").length;
        const dislikes = rows.length - likes;
        verdict = rows.length === 0 ? undefined : likes >= dislikes ? "like" : "dislike";
      }
      // Your own face follows your click at once; everyone else's comes from the server.
      const faceRows = (fb.faces.get(id) ?? []).filter((row) => row.email !== myKey);
      const faces = faceRows.map((row) => `${row.who ?? row.email}:${row.verdict}`);
      if (mine && me) faces.unshift(`${me.who}:${mine}`);
      map.set(id, {
        verdict,
        mine,
        faces: faces.join(","),
        comments: fb.comments.get(id)?.count ?? 0,
        fresh: fb.fresh.has(id),
        lists: listsOf.get(id) ?? "",
        archived: isArchived(id),
        approved: approving ? isApproved(id) : undefined,
      });
    }
    return map;
  }, [page.items, mineOf, fb, isOwner, myKey, me, listsOf, isArchived, approving, isApproved]);

  // ---------------------------------------------------------- style verdicts
  // Per style: your own verdict, the faces shown next to it (reviewers plus
  // you, like frames) and the reviewers' likes and dislikes for the owner.
  const styleMarks = useMemo(() => {
    const map = new Map<string, StyleMark & { theirLikes: number; theirDislikes: number }>();
    const entry = (styleId: string) => {
      let row = map.get(styleId);
      if (!row) {
        row = { faces: "", theirLikes: 0, theirDislikes: 0 };
        map.set(styleId, row);
      }
      return row;
    };
    const faces = new Map<string, string[]>();
    for (const row of feedback.styleVerdicts) {
      const own = row.email === myKey;
      const reviewer = row.role !== "owner";
      const mark = entry(row.styleId);
      if (own) mark.mine = row.verdict;
      if (reviewer && !own) {
        if (row.verdict === "like") mark.theirLikes += 1;
        else mark.theirDislikes += 1;
      }
      if (reviewer || own) {
        const list = faces.get(row.styleId) ?? [];
        const face = `${own && me ? me.who : row.who}:${row.verdict}`;
        if (own) list.unshift(face);
        else list.push(face);
        faces.set(row.styleId, list);
      }
    }
    for (const [styleId, list] of faces) entry(styleId).faces = list.join(",");
    return map;
  }, [feedback.styleVerdicts, myKey, me]);

  const setStyleVerdictMutation = useMutation(api.review.setStyleVerdict).withOptimisticUpdate((store, mutationArgs) => {
    const current = store.getQuery(api.review.feedback, { slug: mutationArgs.slug });
    if (!current) return;
    const rest = current.styleVerdicts.filter((row) => !(row.styleId === mutationArgs.styleId && row.email === myKey));
    const styleVerdicts = mutationArgs.verdict === null ? rest : [
      ...rest,
      {
        styleId: mutationArgs.styleId, email: myKey, who: me?.who ?? "owner",
        role: isOwner || isPreview ? "owner" as const : viewer.role, verdict: mutationArgs.verdict, updatedAt: Date.now(),
      },
    ];
    store.setQuery(api.review.feedback, { slug: mutationArgs.slug }, { ...current, styleVerdicts });
  });

  // ---------------------------------------------------------- view
  const [rawView, setView] = useState<ViewState>(() => initialView(initialSearch, initialPage));
  // Frames are read by place, for everyone (Michael, 25 Dec 2026: "at this
  // point we don't care about styles no more, especially directors"). The style
  // data stays; STYLES_ON brings its picker, headings, recipes and votes back
  // for the owner.
  const stylesOn = STYLES_ON && isOwner;
  const view = useMemo<ViewState>(() => {
    const style = stylesOn ? rawView.style : "";
    const filter = isOwner ? rawView.filter : "all";
    const plain = rawView.mode === "folders" && rawView.kind === "all" && rawView.style === style && rawView.filter === filter;
    return plain ? rawView : { ...rawView, mode: "folders", kind: "all", style, filter };
  }, [rawView, stylesOn, isOwner]);
  const pushNext = useRef(false);
  const pushedOpen = useRef(false);
  // The address names a round only when it is not the current one.
  const roundInUrl = page.versions.find((row) => row.id === page.versionId && !row.isCurrent)?.label ?? "";
  // Opening another folder or section is a step of its own, so the browser's
  // Back returns to the covers it was opened from.
  const place = useRef("");
  useEffect(() => {
    const here = `${view.section}/${view.folder}/${view.world}`;
    const moved = place.current !== "" && place.current !== here;
    place.current = here;
    const mode = pushNext.current || moved ? "push" : "replace";
    pushNext.current = false;
    writeViewState({ ...view, round: roundInUrl }, mode);
  }, [view, roundInUrl]);
  useEffect(() => {
    const onPop = () => {
      pushedOpen.current = false;
      const parsed = readViewState(window.location.search, "m");
      const folder = parsed.folder ?? (parsed.section === "characters" ? MAIN_CAST : "");
      if (parsed.section) place.current = `${parsed.section}/${folder}/${parsed.world ?? ""}`;
      setView((current) => ({
        ...current,
        section: parsed.section ?? current.section,
        folder,
        world: parsed.world ?? "",
        open: parsed.open ?? "",
        style: parsed.style ?? "",
        filter: parsed.filter ?? "all",
        projectWide: parsed.projectWide,
        mode: parsed.mode ?? "styles",
      }));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const freshFolders = useMemo(() => {
    const set = new Set<string>();
    if (!isOwner) return set;
    for (const item of page.items) if (fb.fresh.has(item.assetId)) set.add(item.folderId);
    return set;
  }, [isOwner, page.items, fb.fresh]);

  const fantasyWorlds = useMemo(
    () => buildFantasyWorlds(index.folders, index.itemsByFolder, page.styles, freshFolders),
    [index.folders, index.itemsByFolder, page.styles, freshFolders],
  );

  const rawFolder: ReviewFolder | null = view.folder
    ? index.folders.find((row) => row.section === view.section && row.slug === view.folder) ?? null
    : null;
  const folder = rawFolder && characters.hasRoster
    ? characters.names.get(rawFolder.id) ?? rawFolder
    : rawFolder;
  const navAreas = useMemo(() => {
    const areas = index.areas[view.section];
    if (view.section !== "characters" || !characters.hasRoster) return areas;
    return [...characters.areas, ...areas.map((group) => ({
      ...group, folders: group.folders.filter((row) => !characters.cast.has(row.id)),
    })).filter((group) => group.folders.length)];
  }, [index.areas, view.section, characters]);
  const activeFantasyWorld = useMemo(() => {
    if (view.section !== "fantasies") return null;
    if (folder) return fantasyWorlds.find((w) => w.folders.some((row) => row.id === folder.id)) ?? null;
    if (view.world) return fantasyWorlds.find((w) => w.slug === view.world) ?? null;
    return null;
  }, [view.section, view.world, folder, fantasyWorlds]);
  const styleRow = view.style ? index.styleBySlug.get(view.style) ?? null : null;
  // Owner only: each style's Midjourney recipe, copy-ready (the backend answers null to anyone else).
  const recipeRows = useQuery(api.styleRecipes.reviewStyleRecipes, stylesOn ? { slug } : "skip");
  const recipeByStyle = useMemo(() => new Map((recipeRows ?? []).map((row) => [row.styleId as string, row])), [recipeRows]);
  const styleCopy = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of recipeRows ?? []) if (row.recipes[0]) map.set(row.styleId, row.recipes[0].params);
    return map;
  }, [recipeRows]);
  const listView = isOwner && viewingList && lists.items[viewingList].length ? viewingList : null;
  const listSet = useMemo(() => new Set(listView ? lists.items[listView] : []), [listView, lists]);
  const inCharacters = view.section === "characters";
  const showArchive = view.filter === "archived";
  const projectWide = approving && view.projectWide && !listView;
  const mainCast = inCharacters && !projectWide && !listView && view.folder === MAIN_CAST && characters.hasRoster;

  const scope = useMemo(() => {
    if (projectWide) return page.items;
    if (listView) return page.items.filter((item) => listSet.has(item.assetId));
    const sheets = (id: string) => {
      const all = index.itemsByFolder.get(id) ?? [];
      const cast = characters.hasRoster && characters.cast.get(id);
      // Discarded sheets stay reachable from Show → Discarded. Untagged
      // studies stay in All characters, out of the selected comparisons.
      return cast ? [...cast, ...all.filter((item) => isArchived(item.assetId))] : all;
    };
    if (folder) return sheets(folder.id);
    if (mainCast) return characters.roster.flatMap((row) => sheets(row.id));
    if (activeFantasyWorld) return activeFantasyWorld.folders.flatMap((row) => index.itemsByFolder.get(row.id) ?? []);
    return index.folders.filter((row) => row.section === view.section).flatMap((row) => index.itemsByFolder.get(row.id) ?? []);
  }, [index, folder, activeFantasyWorld, view.section, projectWide, listView, listSet, page.items, mainCast, characters, isArchived]);

  // Keep the full scope for the Discarded filter, but don't put an archived
  // cover or a style with no visible frames back above the current sheets.
  const chipScope = useMemo(() => {
    return scope.filter((item) => showArchive
      ? isArchived(item.assetId)
      : !isArchived(item.assetId));
  }, [scope, showArchive, isArchived]);

  // A style is a filter only while it has frames in what is open: none left in the
  // shown round, or none in this folder (Michael, 8 Dec 2026: the storyboard folders
  // read "No frames here yet" under a style they have no frames in), shows them all.
  const style =
    styleRow && index.roundStyles.has(styleRow.id) && chipScope.some((item) => item.styleId === styleRow.id) ? styleRow : null;

  const styleChips = useMemo(() => {
    const counts = new Map<string, number>();
    // Each chip's picture comes from what is on screen (Michael, 8 Dec 2026:
    // "still we have the locations styles and characters on thumbnail"): on
    // Locations a style shows one of its location frames, on Characters one of
    // its characters, never the style's own cover from another section.
    const pictures = new Map<string, string>();
    const spare = new Map<string, string>();
    for (const item of chipScope) {
      if (!item.styleId) continue;
      counts.set(item.styleId, (counts.get(item.styleId) ?? 0) + 1);
      const src = thumbAtLeast(item.thumbs, 400)?.src;
      if (!src) continue;
      if (!isArchived(item.assetId)) { if (!pictures.has(item.styleId)) pictures.set(item.styleId, src); }
      else if (!spare.has(item.styleId)) spare.set(item.styleId, src);
    }
    // Only styles with frames in what is on screen (folder and section):
    // an empty style would show as a greyed chip, which reads as noise.
    return page.styles
      .filter((row) => index.roundStyles.has(row.id) && (counts.get(row.id) ?? 0) > 0)
      .map((row) => ({
        ...row,
        cover: pictures.get(row.id) ?? spare.get(row.id) ?? row.cover,
        slug: slugOf(row.label), count: counts.get(row.id) ?? 0, roundCount: index.roundStyleCounts.get(row.id) ?? 0,
      }));
  }, [chipScope, page.styles, index, isArchived]);

  const styleScoped = useMemo(() => (style ? scope.filter((item) => item.styleId === style.id) : scope), [scope, style]);
  const styled = useMemo(
    () => (view.kind === "all" ? styleScoped : styleScoped.filter((item) => kindShows(view.kind, item.stage))),
    [styleScoped, view.kind],
  );

  const passes = useCallback((item: ReviewItem, filter: FeedbackFilter) => {
    const archived = isArchived(item.assetId);
    if (filter === "archived") return archived;
    if (archived) return false;
    if (filter === "all") return true;
    const mark = marks.get(item.assetId);
    if (!mark) return false;
    if (filter === "liked") return mark.verdict === "like";
    if (filter === "disliked") return mark.verdict === "dislike";
    if (filter === "approved") return mark.approved === true;
    if (filter === "waiting") return mark.approved === false && !mark.archived;
    if (filter === "commented") return mark.comments > 0;
    if (filter === "todo") return !mark.verdict && mark.comments === 0;
    if (filter === "feedback") {
      const comment = fb.comments.get(item.assetId);
      return (fb.theirs.get(item.assetId)?.length ?? 0) > 0 || Boolean(comment && !comment.lastByOwner);
    }
    return mark.fresh;
  }, [marks, fb, isArchived]);

  const filterCounts = useMemo(() => {
    const counts = Object.fromEntries(FILTER_KEYS.map((key) => [key, 0])) as Record<FeedbackFilter, number>;
    for (const item of styled) for (const key of FILTER_KEYS) if (passes(item, key)) counts[key] += 1;
    return counts;
  }, [styled, passes]);

  const visible = useMemo(() => styled.filter((item) => passes(item, view.filter)), [styled, passes, view.filter]);

  // Styles (the default view, Michael 17 Nov 2026: one layout, the frames
  // grouped by style): one section per style in carousel order, across the
  // places on screen. Inside a style the frames run in folder order (script
  // order of the places), so every style reads in the same place sequence.
  const byStyleView = view.mode === "styles" && !listView;
  const baseGroups = useMemo<GridGroup[]>(() => {
    if (byStyleView) {
      const folderRank = new Map(index.folders.map((row, position) => [row.id as string, position]));
      const sorted = [...visible].sort((a, b) => (folderRank.get(a.folderId) ?? 999) - (folderRank.get(b.folderId) ?? 999) || a.order - b.order);
      const byStyle = new Map<string, ReviewItem[]>();
      const seen = new Set<string>();
      for (const item of sorted) {
        const key = item.styleId && index.styleOrder.has(item.styleId) ? item.styleId : "none";
        // A frame in two folders (a place and a person) shows once per style.
        if (seen.has(`${key}|${item.assetId}`)) continue;
        seen.add(`${key}|${item.assetId}`);
        const list = byStyle.get(key) ?? [];
        list.push(item);
        byStyle.set(key, list);
      }
      const out: GridGroup[] = page.styles
        .filter((row) => byStyle.has(row.id))
        .map((row) => ({
          key: row.id as string,
          title: row.label,
          styleId: row.id as string,
          kicker: isOwner && row.hidden ? "hidden" : undefined,
          recipe: isOwner ? recipeByStyle.get(row.id)?.recipes[0] : undefined,
          items: byStyle.get(row.id)!,
        }));
      const loose = byStyle.get("none");
      if (loose) out.push({ key: "none", title: "No style", items: loose });
      return out;
    }
    if (listView || projectWide) {
      return index.folders
        .map((row) => ({ key: row.id as string, title: row.name, kicker: SECTION_SINGULAR[row.section], items: visible.filter((item) => item.folderId === row.id) }))
        .filter((group) => group.items.length > 0);
    }
    if (folder && !style && stylesOn) {
      // "All styles": one section per style, in carousel order.
      const out: GridGroup[] = page.styles
        .map((row) => ({ key: row.id as string, title: row.label, styleId: row.id as string, recipe: isOwner ? recipeByStyle.get(row.id)?.recipes[0] : undefined, items: visible.filter((item) => item.styleId === row.id) }))
        .filter((group) => group.items.length > 0);
      const loose = visible.filter((item) => !item.styleId || !index.styleOrder.has(item.styleId));
      if (loose.length) out.push({ key: "none", title: page.styles.length ? "Other" : undefined, items: loose });
      return out;
    }
    if (!folder && activeFantasyWorld) {
      // One world: a section per folder, as the main page shows its places.
      return activeFantasyWorld.folders
        .map((row) => {
          const label = fantasyFolderLabel(row, activeFantasyWorld.name);
          const facet = FANTASY_FACET_LABEL[fantasyFacetOf(row)];
          return {
            key: row.id as string,
            title: label,
            kicker: label === facet ? undefined : facet,
            items: visible.filter((item) => item.folderId === row.id),
          };
        })
        .filter((group) => group.items.length > 0);
    }
    if (!folder && view.section === "fantasies") {
      // Every fantasy: a section per world, its note under the heading.
      return fantasyWorlds
        .map((world) => {
          const ids = new Set(world.folders.map((row) => row.id as string));
          return {
            key: `world:${world.slug}`,
            title: world.name,
            kicker: fantasyLayersLine(world) || undefined,
            line: world.note,
            items: visible.filter((item) => ids.has(item.folderId)),
          };
        })
        .filter((group) => group.items.length > 0);
    }
    if (!folder) {
      const rows = mainCast ? characters.roster : navAreas.flatMap((group) => group.folders);
      return rows
        .map((row) => ({
          key: row.id as string,
          title: row.name,
          kicker: row.area,
          items: visible.filter((item) => item.folderId === row.id),
        }))
        .filter((group) => group.items.length > 0);
    }
    return [{ key: "frames", items: visible }];
  }, [byStyleView, listView, projectWide, folder, activeFantasyWorld, fantasyWorlds, style, visible, page.styles, index, view.section, isOwner, stylesOn, recipeByStyle, mainCast, characters.roster, navAreas]);

  // One block of frames per section: the References / Stylistic split went
  // with its headings (Michael, 16 Dec 2026).
  const groups = baseGroups;
  const castLayout = !projectWide && !listView && !showArchive && (mainCast || (folder && characters.hasRoster && characters.cast.has(folder.id)))
    ? visible.length === 1 ? "single" : mainCast ? "overview" : "compare"
    : undefined;

  // The open view steps through the style a frame was opened in.
  const bookScope = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!byStyleView) return map;
    for (const group of groups) {
      const ids = group.items.map((item) => item.assetId as string);
      for (const id of ids) if (!map.has(id)) map.set(id, ids);
    }
    return map;
  }, [byStyleView, groups]);

  // Frames of several styles on screen (All locations, a folder in all
  // styles, a list): each tile names its style on hover. The owner reads the
  // world style's name, everyone else the review label (page.styles.name is
  // already that split). Never in the style book: its headings say it.
  const styleNames = useMemo(() => {
    const used = new Set(visible.map((item) => item.styleId ?? ""));
    if (!stylesOn || used.size < 2) return undefined;
    return new Map(page.styles.map((row) => [row.id as string, view.section === "characters" ? row.label : row.name]));
  }, [visible, page.styles, view.section, stylesOn]);

  const flatIds = useMemo(
    () => groups.flatMap((group) => group.items.map((item) => item.assetId as string)),
    [groups],
  );

  // ---------------------------------------------------------- feedback UI
  const [flashes, setFlashes] = useState<Flash[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  const toast = useCallback((text: string, error = false, action?: Toast["action"]) => {
    seq.current += 1;
    const key = seq.current;
    setToasts((current) => [...current.slice(-2), { key, text, error, action }]);
    window.setTimeout(() => setToasts((current) => current.filter((row) => row.key !== key)), action ? 7000 : 3500);
  }, []);
  const dismissToast = useCallback((key: number) => setToasts((current) => current.filter((row) => row.key !== key)), []);

  const flash = useCallback((ids: string[], label: string, tone: Flash["tone"], color?: string) => {
    seq.current += 1;
    const batch = `f${seq.current}`;
    const points: Array<{ x: number; y: number }> = [];
    const stage = document.querySelector(".rv-lb-stage");
    if (stage) {
      const rect = stage.getBoundingClientRect();
      points.push({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    } else {
      for (const id of ids.slice(0, 40)) {
        const rect = document.querySelector(`.rv-t[data-id="${id}"]`)?.getBoundingClientRect();
        if (rect && rect.bottom > 0 && rect.top < window.innerHeight) points.push({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      }
    }
    if (points.length === 0) return;
    setFlashes((current) => [...current, ...points.map((point, offset) => ({ ...point, key: `${batch}-${offset}`, label, tone, color }))]);
    window.setTimeout(() => setFlashes((current) => current.filter((row) => !row.key.startsWith(`${batch}-`))), 1000);
  }, []);

  const setVerdictMutation = useMutation(api.review.setVerdict);
  const applyVerdict = useCallback((ids: string[], verdict: Verdict) => {
    if (!canVote || ids.length === 0) return;
    const next = ids.every((id) => mineOf(id) === verdict) ? null : verdict;
    seq.current += 1;
    const mySeq = seq.current;
    setPending((current) => {
      const map = new Map(current);
      for (const id of ids) map.set(id, { verdict: next, seq: mySeq });
      return map;
    });
    if (next === null) flash(ids, "Cleared", "plain");
    else flash(ids, next === "like" ? (ids.length > 1 ? `Liked ${ids.length}` : "Liked") : ids.length > 1 ? `Disliked ${ids.length}` : "Disliked", next);
    setVerdictMutation({ slug, assetIds: ids as Id<"assets">[], verdict: next })
      .catch((error) => toast(errorText(error), true))
      .finally(() =>
        setPending((current) => {
          const map = new Map(current);
          for (const id of ids) if (map.get(id)?.seq === mySeq) map.delete(id);
          return map;
        }),
      );
  }, [canVote, mineOf, flash, setVerdictMutation, slug, toast]);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const targetRef = useRef<string | null>(null);
  const setArchivedMutation = useMutation(api.review.setArchived);
  const applyArchive = useCallback((ids: string[]) => {
    if (!draftId || ids.length === 0) return;
    if (ids.some((id) => index.byAsset.get(id)?.galleryArchived)) {
      toast("Restore Gallery archives in the Gallery first.");
      return;
    }
    const archived = !ids.every((id) => isArchived(id));
    setArchivedOverride((current) => {
      const map = new Map(current);
      for (const id of ids) map.set(id, archived);
      return map;
    });
    setSelected(new Set());
    targetRef.current = null;
    const count = ids.length > 1 ? ` ${ids.length}` : "";
    flash(ids, archived ? `Dropped${count}` : `Restored${count}`, archived ? "dislike" : "plain");
    const settle = () =>
      setArchivedOverride((current) => {
        const map = new Map(current);
        for (const id of ids) if (map.get(id) === archived) map.delete(id);
        return map;
      });
    setArchivedMutation({ slug, draftId, assetIds: ids as Id<"assets">[], archived })
      .then(() => toast(archived ? "Moved to project archive" : "Restored as private"))
      .catch((error) => toast(errorText(error), true))
      .finally(settle);
  }, [draftId, index, isArchived, flash, setArchivedMutation, slug, toast]);

  // Approve frames into the round being prepared, or take them back to waiting.
  const setApprovedMutation = useMutation(api.review.setApproved);
  const applyApprove = useCallback((ids: string[]) => {
    if (!isOwner || ids.length === 0) return;
    if (!draftId) {
      const draft = page.versions.find((row) => row.isDraft);
      toast(draft ? `This round is sent. Promote frames in the next round, ${draft.label}.` : "This round is sent. Choose frames in the next round.");
      return;
    }
    if (ids.some(isArchived)) {
      toast("Restore archived frames before promoting them.");
      return;
    }
    const approved = !ids.every((id) => isApproved(id));
    if (view.filter === "approved" || view.filter === "waiting") setSelected(new Set());
    setApprovedOverride((current) => {
      const map = new Map(current);
      for (const id of ids) map.set(id, approved);
      return map;
    });
    const count = ids.length > 1 ? ` ${ids.length}` : "";
    flash(ids, approved ? `Promoted${count}` : `Private${count}`, approved ? "like" : "plain");
    setApprovedMutation({ slug, draftId, assetIds: ids as Id<"assets">[], approved })
      .catch((error) => toast(errorText(error), true))
      .finally(() => {
        // The live round has the answer now; drop the guesses.
        setApprovedOverride((current) => {
          const map = new Map(current);
          for (const id of ids) if (map.get(id) === approved) map.delete(id);
          return map;
        });
      });
  }, [isOwner, draftId, view.filter, page.versions, isApproved, isArchived, flash, setApprovedMutation, slug, toast]);

  // Like or dislike a whole style; the same choice again clears it.
  const applyStyleVerdict = useCallback((styleId: string, verdict: Verdict) => {
    if (!canVote) return;
    const label = page.styles.find((row) => row.id === styleId)?.label ?? "Style";
    const next = styleMarks.get(styleId)?.mine === verdict ? null : verdict;
    setStyleVerdictMutation({ slug, styleId: styleId as Id<"worldStyles">, verdict: next })
      .then(() => toast(next === null ? `${label}: cleared` : `${label}: ${next === "like" ? "liked" : "disliked"} as a style`))
      .catch((error) => toast(errorText(error), true));
  }, [canVote, page.styles, styleMarks, setStyleVerdictMutation, slug, toast]);

  const addComment = useMutation(api.review.addComment).withOptimisticUpdate((store, mutationArgs) => {
    const current = store.getQuery(api.review.feedback, { slug: mutationArgs.slug });
    if (!current) return;
    const comments = [...current.comments];
    const now = Date.now();
    for (const id of mutationArgs.assetIds) {
      const at = comments.findIndex((row) => row.assetId === id);
      if (at >= 0) comments[at] = { ...comments[at]!, count: comments[at]!.count + 1, open: comments[at]!.open + 1, lastAt: now, lastByOwner: isOwner };
      else comments.push({ assetId: id, count: 1, open: 1, lastAt: now, lastByOwner: isOwner });
    }
    store.setQuery(api.review.feedback, { slug: mutationArgs.slug }, { ...current, comments });
  });

  const toggleList = useCallback((key: ListKey, ids: string[]) => {
    if (!isOwner || ids.length === 0) return;
    const has = ids.every((id) => lists.items[key].includes(id));
    const items = has ? lists.items[key].filter((id) => !ids.includes(id)) : [...lists.items[key], ...ids.filter((id) => !lists.items[key].includes(id))];
    const next: Lists = { names: lists.names, items: { ...lists.items, [key]: items } };
    setLists(next);
    writeLists(slug, next);
    const count = ids.length > 1 ? ` · ${ids.length}` : "";
    flash(ids, `${has ? "Out of" : "In"} ${lists.names[key]}${count}`, "list", LIST_COLORS[key]);
  }, [isOwner, lists, slug, flash]);

  const renameList = useCallback((key: ListKey, name: string) => {
    setLists((current) => {
      const next: Lists = { names: { ...current.names, [key]: name }, items: current.items };
      writeLists(slug, next);
      return next;
    });
  }, [slug]);

  // ---------------------------------------------------------- selection
  const anchor = useRef<string | null>(null);
  const flatRef = useRef(flatIds);
  const bookScopeRef = useRef(bookScope);
  useEffect(() => {
    flatRef.current = flatIds;
    bookScopeRef.current = bookScope;
  }, [flatIds, bookScope]);

  const clearSelection = useCallback(() => {
    setSelected((current) => (current.size ? new Set() : current));
    anchor.current = null;
  }, []);
  const toggleSelect = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    anchor.current = id;
  }, []);
  const rangeSelect = useCallback((id: string) => {
    const ids = flatRef.current;
    const from = anchor.current ? ids.indexOf(anchor.current) : -1;
    const to = ids.indexOf(id);
    if (from < 0 || to < 0) {
      toggleSelect(id);
      return;
    }
    const [low, high] = from < to ? [from, to] : [to, from];
    setSelected((current) => new Set([...current, ...ids.slice(low, high + 1)]));
  }, [toggleSelect]);
  const boxSelect = useCallback((ids: Set<string>) => {
    setSelected((current) => (current.size === ids.size && [...ids].every((id) => current.has(id)) ? current : ids));
  }, []);
  const selectMany = useCallback((ids: string[]) => {
    setSelected((current) => new Set([...current, ...ids]));
  }, []);

  // ---------------------------------------------------------- view changes
  const [removingStyle, setRemovingStyle] = useState<StyleChip | null>(null);
  const changeView = useCallback((patch: Partial<ViewState>, opts: { clear?: boolean } = {}) => {
    setView((current) => ({
      ...current,
      ...(current.projectWide && (patch.folder !== undefined || patch.section || patch.round !== undefined || patch.filter)
        ? { projectWide: false, filter: "all" as const, style: "" } : {}),
      ...patch,
    }));
    if (opts.clear) clearSelection();
  }, [clearSelection]);

  const onSection = useCallback((section: ReviewSection) => {
    setViewingList(null);
    // Every section opens on the covers of its places.
    changeView({ section, folder: "", world: "", style: "", filter: "all", mode: "folders" }, { clear: true });
    window.scrollTo({ top: 0 });
  }, [changeView]);
  const onFantasyWorld = useCallback((worldSlug: string) => {
    setViewingList(null);
    changeView({ section: "fantasies", world: worldSlug, folder: "", style: "" }, { clear: true });
    window.scrollTo({ top: 0 });
  }, [changeView]);
  const onFolder = useCallback((slugValue: string) => {
    setViewingList(null);
    const matched = slugValue ? index.folders.find((row) => row.section === view.section && row.slug === slugValue) : undefined;
    const nextWorld =
      matched && matched.section === "fantasies"
        ? slugOf(fantasyWorldNameOf(matched))
        : view.section === "fantasies"
          ? ""
          : view.world;
    const resetCast = view.section === "characters" && (!slugValue || slugValue === MAIN_CAST);
    const clearStyle = view.section === "characters" && matched && style &&
      !(characters.cast.get(matched.id) ?? index.itemsByFolder.get(matched.id))?.some((item) => item.styleId === style.id);
    changeView({
      folder: slugValue,
      world: nextWorld,
      ...(resetCast || clearStyle ? { style: "" } : {}),
      ...(resetCast ? { filter: "all" as const } : {}),
    }, { clear: true });
    window.scrollTo({ top: 0 });
  }, [changeView, index, view.section, view.world, characters.cast, style]);
  const onStyle = useCallback((slugValue: string) => {
    changeView({ style: slugValue });
    window.scrollTo({ top: 0 });
  }, [changeView]);
  const onFilter = useCallback((filter: FeedbackFilter) => {
    const switchArchive = (filter === "archived") !== showArchive;
    changeView(switchArchive ? { filter, style: "" } : { filter }, { clear: true });
  }, [changeView, showArchive]);
  const onSize = useCallback((size: GridSize) => changeView({ size }), [changeView]);

  // ---------------------------------------------------------- tour (first visit)
  // Producers and the director get a short tour the first time they open
  // the review; "How it works" plays it again. Michael sees it only on ask.
  const [touring, setTouring] = useState(false);
  const startTour = useCallback(() => setTouring(true), []);
  const endTour = useCallback(() => {
    setTouring(false);
    markTourSeen(slug);
  }, [slug]);
  useEffect(() => {
    if (isOwner || isPreview || tourSeen(slug)) return;
    const timer = window.setTimeout(startTour, 900);
    return () => window.clearTimeout(timer);
    // Once per page load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tourSteps = useMemo<TourStep[]>(() => [
    {
      title: `Welcome to ${page.project.title}`,
      body: "This page holds the art direction of the film, round by round. A one-minute tour shows how to find your way and how to tell us what you think.",
    },
    {
      target: ".rv-lc, .rv-prow",
      title: "Grouped by location",
      body: "Every place of the film on one line. Pick one to see all its frames; the arrows step to the next.",
    },
    {
      target: ".rv-groups .rv-t",
      title: "One frame",
      body: canVote
        ? "Hover a frame and press 1 to like it, 2 to dislike it, C to comment on it, O to open it large. The buttons on the frame do the same."
        : "Hover a frame to see what it is, and press O to open it large.",
    },
    {
      target: ".rv-round-btn",
      title: "Rounds",
      body: "New work arrives as a new round. Earlier rounds stay exactly as they were sent; open this to look back.",
    },
    {
      target: '[data-tour="help"]',
      title: "Any time",
      body: "This button plays the tour again and lists the keys.",
    },
  ], [page.project.title, canVote]);

  // ---------------------------------------------------------- style comments
  const styleTalk = useMemo<StyleTalkInfo>(() => ({
    slug,
    canComment: canVote,
    isOwner,
    people,
    counts: new Map((feedback.styleComments ?? []).map((row) => [row.styleId as string, { count: row.count, open: row.open }])),
    onToast: toast,
  }), [slug, canVote, isOwner, people, feedback.styleComments, toast]);

  // ---------------------------------------------------------- send options (owner)
  const sendInfo = useMemo(() => {
    if (!isOwner) return { hiddenStyles: [] as string[], recipients: [] as string[] };
    const hidden = new Map(page.styles.filter((row) => row.hidden).map((row) => [row.id as string, row.name || row.label]));
    const approved = new Set<string>();
    for (const item of page.items) {
      if (!item.styleId || !hidden.has(item.styleId) || item.archived) continue;
      if (item.held === false) approved.add(item.styleId);
    }
    const label = (id: string) => hidden.get(id)!;
    const recipients = feedback.reviewers
      .map((row) => firstName(row.name || row.email.split("@")[0]!));
    return { hiddenStyles: [...approved].map(label), recipients };
  }, [isOwner, page.styles, page.items, feedback.reviewers]);
  const onViewList = useCallback((key: ListKey | null) => {
    setViewingList(key);
    // A list is shown in the folder view.
    if (key) setView((current) => ({ ...current, mode: "folders", projectWide: false, filter: "all", style: "" }));
    clearSelection();
    window.scrollTo({ top: 0 });
  }, [clearSelection]);

  // Rounds: switching shows the round's title and note under the bar for a moment.
  const [roundMessage, setRoundMessage] = useState<{ key: string; title: string; note?: string } | null>(null);
  const messageTimer = useRef(0);
  const onRound = useCallback((version: ReviewVersion | null) => {
    // The owner lands on the draft when there is one, so the published round
    // has to be asked for by id; for everyone else it is the default.
    const ownerDraftDefault = isOwner && page.versions.some((row) => row.isDraft);
    const isDefault = !version || (version.isCurrent && !version.isDraft && !ownerDraftDefault);
    setArgs((current) => (isDefault ? { asDirector: current.asDirector } : { versionId: version!.id, asDirector: current.asDirector }));
    changeView({ round: isDefault ? "" : version!.label, open: "", filter: "all" }, { clear: true });
    // The next round explains itself in the owner strip; published rounds get their note here.
    if (version && !version.isDraft && (version.title || version.note)) {
      const title = `${version.label}${version.title ? ` · ${version.title}` : ""}`;
      setRoundMessage({ key: `${version.id}-${Date.now()}`, title, note: version.note });
      window.clearTimeout(messageTimer.current);
      messageTimer.current = window.setTimeout(() => setRoundMessage(null), 6000);
    }
  }, [changeView, isOwner, page.versions]);
  const onPickRound = useCallback((version: ReviewVersion) => {
    if (version.id === page.versionId) return;
    onRound(version);
  }, [onRound, page.versionId]);
  useEffect(() => () => window.clearTimeout(messageTimer.current), []);

  const roundOrder = useMemo(() => {
    const published = page.versions.filter((row) => row.status === "published").sort((a, b) => a.number - b.number);
    const draft = isOwner ? page.versions.find((row) => row.isDraft) : undefined;
    return draft ? [...published, draft] : published;
  }, [page.versions, isOwner]);
  const stepRound = useCallback((delta: number) => {
    const at = roundOrder.findIndex((row) => row.id === page.versionId);
    const next = roundOrder[Math.max(0, Math.min(roundOrder.length - 1, (at < 0 ? roundOrder.length - 1 : at) + delta))];
    if (next && next.id !== page.versionId) onRound(next);
  }, [roundOrder, page.versionId, onRound]);

  // ---------------------------------------------------------- open view
  const [lightbox, setLightbox] = useState<{ ids: string[]; focus: number }>({ ids: [], focus: 0 });
  const openFrame = useCallback((assetId: string, focusComment = false) => {
    const item = index.byAsset.get(assetId);
    if (!item) return;
    const ids = bookScopeRef.current.get(assetId) ?? flatRef.current;
    setLightbox((current) => ({ ids, focus: focusComment ? current.focus + 1 : current.focus }));
    setView((current) => {
      if (!current.open) {
        pushNext.current = true;
        pushedOpen.current = true;
      }
      return { ...current, open: item.code };
    });
  }, [index]);

  // ---------------------------------------------------------- the bell
  // A notification takes you to its frame (in its folder), style or round.
  const onNoteFrame = useCallback((assetId: string, comment: boolean, version?: string) => {
    const item = index.byAsset.get(assetId);
    if (!item) {
      toast(version ? `That frame is in round ${version}, not in the one on screen.` : "That frame is not in the round on screen.");
      return;
    }
    const folder = index.folderById.get(item.folderId);
    setViewingList(null);
    if (folder) changeView({ section: folder.section, folder: folder.slug, style: "", filter: "all" }, { clear: true });
    window.setTimeout(() => openFrame(assetId, comment), 40);
  }, [index, changeView, openFrame, toast]);
  const onNoteRound = useCallback((versionId: string) => {
    const version = page.versions.find((row) => row.id === versionId);
    if (version && version.id !== page.versionId) onRound(version);
  }, [page.versions, page.versionId, onRound]);
  const bell = useMemo(
    () => <Bell slug={slug} mediaBase={page.mediaBase} people={people} onFrame={onNoteFrame} onRound={onNoteRound} />,
    [slug, page.mediaBase, people, onNoteFrame, onNoteRound],
  );

  const openItem = view.open ? index.byCode.get(view.open) : undefined;
  const lightboxIds = lightbox.ids.length && openItem && lightbox.ids.includes(openItem.assetId)
    ? lightbox.ids
    : (openItem && bookScope.get(openItem.assetId)) || flatIds;
  const openPosition = openItem ? Math.max(0, lightboxIds.indexOf(openItem.assetId)) : 0;

  const closeFrame = useCallback(() => {
    const code = view.open;
    if (pushedOpen.current) {
      pushedOpen.current = false;
      window.history.back();
    } else {
      setView((current) => ({ ...current, open: "" }));
    }
    const item = index.byCode.get(code);
    if (item) {
      window.requestAnimationFrame(() => {
        const tile = document.querySelector<HTMLElement>(`.rv-t[data-id="${item.assetId}"]`);
        if (!tile) return;
        document.querySelector(".rv-t[data-active]")?.removeAttribute("data-active");
        tile.setAttribute("data-active", "");
        targetRef.current = item.assetId;
        tile.scrollIntoView({ block: "nearest" });
      });
    }
  }, [view.open, index]);

  const navFrame = useCallback((delta: number) => {
    const ids = lightboxIds;
    if (!openItem || ids.length === 0) return;
    const nextId = ids[Math.min(ids.length - 1, Math.max(0, openPosition + delta))];
    const nextItem = nextId ? index.byAsset.get(nextId) : undefined;
    if (nextItem && nextItem.code !== view.open) setView((current) => ({ ...current, open: nextItem.code }));
  }, [lightboxIds, openItem, openPosition, index, view.open]);

  useEffect(() => {
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback;
    const run = () => {
      void import("./Lightbox");
    };
    if (idle) idle(run);
    else window.setTimeout(run, 1500);
  }, []);

  // ---------------------------------------------------------- actions
  const targets = useCallback(() => {
    const hovered = targetRef.current;
    if (selected.size > 0 && (!hovered || selected.has(hovered))) return [...selected];
    return hovered ? [hovered] : [];
  }, [selected]);

  const commentAll = useCallback(async (body: string) => {
    const ids = [...selected];
    if (!ids.length) return false;
    try {
      const result = await addComment({ slug, assetIds: ids as Id<"assets">[], body });
      toast(`Comment posted on ${plural(result.added, "frame")}.`);
      flash(ids, "Comment posted", "plain");
      return true;
    } catch (error) {
      toast(errorText(error), true);
      return false;
    }
  }, [selected, addComment, slug, toast, flash]);

  const [composeSignal, setComposeSignal] = useState(0);

  const onAct = useCallback((action: TileAction, assetId: string, tile: HTMLElement) => {
    if (action === "copy") {
      const item = index.byAsset.get(assetId);
      if (!item) return;
      void copyText(item.code).then((ok) => {
        if (!ok) return;
        const chip = tile.querySelector(".rv-code");
        chip?.classList.add("ok");
        window.setTimeout(() => chip?.classList.remove("ok"), 900);
        flash([assetId], `Copied ${item.code}`, "plain");
      });
      return;
    }
    const ids = selected.has(assetId) && selected.size > 1 ? [...selected] : [assetId];
    if (action === "approve") applyApprove(ids);
    else if (action === "like" || action === "dislike") applyVerdict(ids, action);
    else if (action === "archive") applyArchive(ids);
    else if (action === "comment") {
      if (ids.length > 1) setComposeSignal((value) => value + 1);
      else openFrame(assetId, true);
    }
  }, [index, selected, applyVerdict, applyApprove, applyArchive, openFrame, flash]);

  const moveActive = useCallback((key: string) => {
    const ids = flatRef.current;
    if (ids.length === 0) return;
    const current = targetRef.current;
    let nextId: string | undefined;
    if (!current || !ids.includes(current)) nextId = ids[0];
    else if (key === "arrowleft" || key === "arrowright") {
      const at = ids.indexOf(current) + (key === "arrowright" ? 1 : -1);
      nextId = ids[Math.max(0, Math.min(ids.length - 1, at))];
    } else {
      const from = document.querySelector(`.rv-t[data-id="${current}"]`)?.getBoundingClientRect();
      if (!from) nextId = ids[0];
      else {
        const centre = from.left + from.width / 2;
        let best: { id: string; row: number; dx: number } | null = null;
        for (const element of document.querySelectorAll<HTMLElement>(".rv-t[data-id]")) {
          const rect = element.getBoundingClientRect();
          const up = key === "arrowup";
          if (up ? rect.bottom > from.top + 2 : rect.top < from.bottom - 2) continue;
          const row = up ? from.top - rect.bottom : rect.top - from.bottom;
          const dx = Math.abs(rect.left + rect.width / 2 - centre);
          if (!best || row < best.row - 4 || (Math.abs(row - best.row) <= 4 && dx < best.dx)) best = { id: element.dataset.id!, row, dx };
        }
        nextId = best?.id ?? current;
      }
    }
    if (!nextId) return;
    document.querySelector(".rv-t[data-active]")?.removeAttribute("data-active");
    const tile = document.querySelector<HTMLElement>(`.rv-t[data-id="${nextId}"]`);
    tile?.setAttribute("data-active", "");
    tile?.scrollIntoView({ block: "nearest" });
    targetRef.current = nextId;
  }, []);

  // Owner, M on a frame: its Midjourney job in a new tab. The tab opens inside
  // the key press (a browser lets only that through) and is pointed at the job
  // once the link is read; a frame from another model closes it again.
  const convex = useConvex();
  const openMidjourney = useCallback((assetId: string) => {
    const tab = window.open("", "_blank");
    const fail = (text: string) => {
      tab?.close();
      toast(text, true);
    };
    convex
      .query(api.review.midjourneyJob, { slug, assetId: assetId as Id<"assets"> })
      .then((url) => {
        if (!url) return fail("This frame has no Midjourney job.");
        if (!tab) return fail("The browser blocked the new tab. Open the frame and click Open in Midjourney.");
        tab.opener = null;
        tab.location.href = url;
      })
      .catch(() => fail("Could not read its Midjourney job."));
  }, [convex, slug, toast]);

  // Keys on the hovered frame (the open view handles its own keys).
  const keys = useRef({
    open: false, isOwner: false, targets, openMidjourney, applyVerdict, applyApprove, applyArchive, openFrame, clearSelection, moveActive, toggleList, stepRound,
    selectedSize: 0, selectAll: () => {}, compose: () => {}, stepSize: (delta: number) => { void delta; }, stepStyle: (delta: number) => { void delta; },
  });
  useEffect(() => {
    keys.current = {
      open: Boolean(view.open),
      isOwner,
      targets,
      openMidjourney,
      applyVerdict,
      applyApprove,
      applyArchive,
      openFrame,
      clearSelection,
      moveActive,
      toggleList,
      stepRound,
      selectedSize: selected.size,
      selectAll: () => setSelected(new Set(flatRef.current)),
      compose: () => setComposeSignal((value) => value + 1),
      // − smaller frames, + larger (S / M / L).
      stepStyle: (delta: number) => {
        if (!stylesOn) return;
        const order = ["", ...styleChips.map((row) => row.slug)];
        const at = Math.max(0, order.indexOf(style ? view.style : ""));
        onStyle(order[(at + delta + order.length) % order.length]!);
      },
      stepSize: (delta: number) => {
        const next = SIZE_STEPS[Math.max(0, Math.min(SIZE_STEPS.length - 1, SIZE_STEPS.indexOf(view.size) + delta))]!;
        if (next !== view.size) onSize(next);
      },
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = keys.current;
      if (state.open || isTyping(event.target)) return;
      if (document.querySelector(".rv-dialog-back, .rv-tour")) return;
      const key = event.key.toLowerCase();
      if (event.altKey && (key === "arrowleft" || key === "arrowright")) {
        event.preventDefault();
        state.stepRound(key === "arrowright" ? 1 : -1);
        return;
      }
      if (event.altKey) return;
      if ((event.metaKey || event.ctrlKey) && key === "a") {
        event.preventDefault();
        state.selectAll();
        return;
      }
      if (event.metaKey || event.ctrlKey) return;
      if (key === "," || key === ".") {
        state.stepStyle(key === "." ? 1 : -1);
      } else if (key === "-" || key === "_" || key === "+" || key === "=") {
        state.stepSize(key === "-" || key === "_" ? -1 : 1);
      } else if (key === "[" || key === "]") {
        state.stepRound(key === "]" ? 1 : -1);
      } else if (key === "?") {
        document.querySelector<HTMLButtonElement>(".rv-bar-r .rv-btn.round")?.click();
      } else if (state.isOwner && key === "m") {
        const ids = state.targets();
        if (ids.length === 1) state.openMidjourney(ids[0]!);
      } else if (state.isOwner && (key === "d" || key === "2")) {
        // The art director drops draft frames.
        const ids = state.targets();
        if (ids.length) state.applyArchive(ids);
      } else if (state.isOwner && key === "1") {
        // The art director approves frames into the next round; like is the director's.
        const ids = state.targets();
        if (ids.length) state.applyApprove(ids);
      } else if (key === "1" || key === "2") {
        const ids = state.targets();
        if (ids.length) state.applyVerdict(ids, key === "1" ? "like" : "dislike");
      } else if (state.isOwner && key >= "3" && key <= "9" && key.length === 1) {
        const ids = state.targets();
        if (ids.length) state.toggleList(LIST_KEYS[Number(key) - 3]!, ids);
      } else if (key === "c") {
        const ids = state.targets();
        if (ids.length > 1) state.compose();
        else if (ids.length === 1) {
          event.preventDefault();
          state.openFrame(ids[0]!, true);
        }
      } else if (key === "o" || key === "enter" || key === " ") {
        const ids = state.targets();
        if (ids.length === 1) {
          event.preventDefault();
          state.openFrame(ids[0]!);
        }
      } else if (key === "escape") {
        if (state.selectedSize) state.clearSelection();
        else document.querySelector(".rv-t[data-active]")?.removeAttribute("data-active");
      } else if (key.startsWith("arrow")) {
        event.preventDefault();
        state.moveActive(key);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------------------------------------------------------- art director: organise
  const onKind = useCallback((kind: FrameKind) => {
    changeView({ kind });
    window.scrollTo({ top: 0 });
  }, [changeView]);

  // Move frames to another folder (drag onto the left nav, or Undo). The
  // draft on screen moves at once; the server settles it.
  const queryArgsRef = useRef(queryArgs);
  useEffect(() => { queryArgsRef.current = queryArgs; }, [queryArgs]);
  const updateItemsMutation = useMutation(api.review.updateItems).withOptimisticUpdate((store, mutationArgs) => {
    if (!mutationArgs.folderId) return;
    const current = store.getQuery(api.review.page, queryArgsRef.current);
    if (!current || "denied" in current) return;
    const shown = current.versions.find((row) => row.id === current.versionId);
    if (!shown?.isDraft) return;
    const ids = new Set<string>(mutationArgs.itemIds);
    store.setQuery(api.review.page, queryArgsRef.current, {
      ...current,
      items: current.items.map((item) => (ids.has(item.id) ? { ...item, folderId: mutationArgs.folderId! } : item)),
    });
  });
  const visibleByAsset = useMemo(() => new Map(visible.map((item) => [item.assetId as string, item])), [visible]);
  const dragIds = useRef<string[]>([]);
  const onDragFrames = useCallback((ids: string[], data: DataTransfer) => {
    dragIds.current = ids;
    data.effectAllowed = "move";
    data.setData(FRAMES_DRAG, ids.join(","));
    // A small label follows the pointer instead of the whole frame.
    const ghost = document.createElement("div");
    ghost.className = "rv-drag-ghost";
    ghost.textContent = ids.length > 1 ? `Move ${ids.length} frames` : `Move ${index.byAsset.get(ids[0]!)?.code ?? "frame"}`;
    document.body.appendChild(ghost);
    data.setDragImage(ghost, 14, 14);
    window.setTimeout(() => ghost.remove(), 0);
    document.querySelector(".rv")?.setAttribute("data-dragframes", "");
  }, [index]);
  const onDragEnd = useCallback(() => {
    document.querySelector(".rv")?.removeAttribute("data-dragframes");
  }, []);
  const onDropFrames = useCallback((folderId: string) => {
    document.querySelector(".rv")?.removeAttribute("data-dragframes");
    const target = index.folderById.get(folderId);
    const ids = dragIds.current;
    dragIds.current = [];
    if (!target || ids.length === 0) return;
    const items = ids.map((id) => visibleByAsset.get(id) ?? index.byAsset.get(id)).filter((item): item is ReviewItem => Boolean(item));
    const moving = items.filter((item) => item.folderId !== folderId);
    if (moving.length === 0) {
      toast(`Already in ${target.name}.`);
      return;
    }
    const itemIds = moving.map((item) => item.id);
    const draftLabel = page.versions.find((row) => row.isDraft)?.label;
    flash(moving.map((item) => item.assetId), moving.length > 1 ? `To ${target.name} · ${moving.length}` : `To ${target.name}`, "plain");
    clearSelection();
    updateItemsMutation({ slug, itemIds, folderId: folderId as Id<"reviewFolders"> })
      .then((result) => {
        const later = shownVersion?.isDraft ? "" : ` · lands in ${result.draftLabel ?? draftLabel ?? "the next round"}`;
        toast(`${plural(result.changed, "frame")} moved to ${target.name}${later}`, false, {
          label: "Undo",
          run: () => {
            const byFolder = new Map<string, Id<"reviewItems">[]>();
            for (const row of result.before) byFolder.set(row.folderId, [...(byFolder.get(row.folderId) ?? []), row.itemId]);
            void Promise.all([...byFolder].map(([from, back]) => updateItemsMutation({ slug, itemIds: back, folderId: from as Id<"reviewFolders"> })))
              .then(() => toast("Moved back."))
              .catch((error) => toast(errorText(error), true));
          },
        });
      })
      .catch((error) => toast(errorText(error), true));
  }, [index, visibleByAsset, toast, page.versions, flash, clearSelection, updateItemsMutation, slug, shownVersion]);

  // New folder, new style, add frames.
  const [artDialog, setArtDialog] = useState<ArtDialog | null>(null);
  const closeArtDialog = useCallback(() => setArtDialog(null), []);
  const onNewFolder = useCallback(() => setArtDialog({ kind: "folder" }), []);
  const onNewStyle = useCallback(() => setArtDialog({ kind: "style" }), []);
  const onFolderCreated = useCallback((section: ReviewSection, folderSlug: string) => {
    setViewingList(null);
    changeView({ section, folder: folderSlug, mode: "folders" }, { clear: true });
  }, [changeView]);
  const onStyleCreated = useCallback((styleId: Id<"worldStyles">) => {
    // A new style is empty: offer to fill it right away.
    window.setTimeout(() => setArtDialog({ kind: "add", styleId }), 60);
  }, []);
  // Pictures dropped from the computer anywhere on the page open Add frames.
  const [fileOver, setFileOver] = useState(false);
  const fileDrop = isOwner
    ? {
        onDragOver: (event: React.DragEvent) => {
          if (artDialog || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          if (!fileOver) setFileOver(true);
        },
        onDragLeave: (event: React.DragEvent) => {
          if (!event.relatedTarget || !(event.currentTarget as Element).contains(event.relatedTarget as Node)) setFileOver(false);
        },
        onDrop: (event: React.DragEvent) => {
          if (artDialog || !event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setFileOver(false);
          const files = [...event.dataTransfer.files].filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/"));
          if (files.length) setArtDialog({ kind: "add", files });
        },
      }
    : {};

  // ---------------------------------------------------------- owner
  const markSeen = useMutation(api.review.markFeedbackSeen);

  // The reviewers' feedback on the shown round, in numbers.
  const stats = useMemo(() => {
    let likes = 0;
    let dislikes = 0;
    let commented = 0;
    let fresh = 0;
    for (const item of page.items) {
      for (const row of fb.theirs.get(item.assetId) ?? []) {
        if (row.verdict === "like") likes += 1;
        else dislikes += 1;
      }
      const comment = fb.comments.get(item.assetId);
      if (comment && comment.count > 0) commented += 1;
      if (fb.fresh.has(item.assetId)) fresh += 1;
    }
    return { likes, dislikes, commented, fresh };
  }, [page.items, fb]);

  const signOut = async () => {
    await fetch(`${reviewBase()}/api/auth/logout`, { method: "POST", credentials: "same-origin" }).catch(() => null);
    window.location.reload();
  };
  const devAs = async (as: "director" | "producer" | "owner") => {
    if (as === "owner") await fetch("/api/auth/dev-login", { method: "POST" }).catch(() => null);
    await fetch(`${reviewBase()}/api/dev-as`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ as }) }).catch(() => null);
    window.location.reload();
  };
  const exitPreview = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("view");
    url.searchParams.delete("r");
    url.searchParams.delete("open");
    window.location.assign(url.toString());
  };

  // ---------------------------------------------------------- render
  const selectedIds = [...selected];
  const selectedItemIds = selectedIds.map((id) => index.byAsset.get(id)?.id).filter(Boolean) as Id<"reviewItems">[];
  const selectedCodes = selectedIds.map((id) => index.byAsset.get(id)?.code).filter(Boolean) as string[];
  const sectionLabel = SECTION_LABEL[view.section];
  const scopeEmpty = styled.length === 0;
  const codeOf = useCallback((assetId: string) => index.byAsset.get(assetId)?.code ?? assetId, [index]);

  const openVerdicts = useMemo<LightboxVerdict[]>(() => {
    if (!openItem) return [];
    return (fb.faces.get(openItem.assetId) ?? []).map((row) => ({
      person: people.get(row.who ?? "") ?? (row.email === myKey ? me : undefined),
      verdict: row.verdict,
      at: row.updatedAt,
    }));
  }, [openItem, fb, people, myKey, me]);

  const [discardSignal, setDiscardSignal] = useState(0);
  const feedbackPanel = isOwner ? (
    <Suspense fallback={null}>
      <FeedbackPanel
        slug={slug}
        openSignIn={feedback.openSignIn !== false}
        people={feedback.people}
        reviewers={feedback.reviewers}
        audience={audience}
        stats={stats}
        onlyTheirs={view.filter === "feedback"}
        onOnlyTheirs={() => changeView({ filter: view.filter === "feedback" ? "all" : "feedback" })}
        onMarkRead={() => void markSeen({ slug }).then(() => toast("Feedback marked as read.")).catch((error) => toast(errorText(error), true))}
        onToast={toast}
      />
    </Suspense>
  ) : null;
  const account = (
    <>
      <div className="rv-who">
        <span>{isOwner || isPreview ? `${viewerName} · owner` : viewer.email ?? viewerName}</span>
        {isPreview ? (
          <button type="button" onClick={exitPreview}>Exit preview</button>
        ) : !isOwner || viewer.email ? (
          <button type="button" onClick={() => void signOut()}>Sign out</button>
        ) : null}
      </div>
      {isDev && !isPreview ? (
        <div className="rv-who">
          <span>Dev</span>
          {isOwner ? (
            <>
              <button type="button" onClick={() => void devAs("director")}>Test director</button>
              <button type="button" onClick={() => void devAs("producer")}>Producer</button>
            </>
          ) : (
            <button type="button" onClick={() => void devAs("owner")}>Back to owner</button>
          )}
        </div>
      ) : null}
    </>
  );

  // The heading says which way the frames are grouped (Michael, 17 Nov
  // 2026: "when we click the location/styles badge we should also change
  // the name, from All locations to All styles"). Styles: "All styles", a
  // place in every style, or one style; Locations: as before.
  const inFantasies = view.section === "fantasies";
  const looks = groups.filter((group) => group.styleId).length;
  const looksLabel = `${looks} ${looks === 1 ? "look" : "looks"}`;
  const headKick = projectWide ? "Whole project" : listView
    ? "Your list"
    : inFantasies && activeFantasyWorld
      ? folder
        ? `${activeFantasyWorld.name} · ${FANTASY_FACET_LABEL[fantasyFacetOf(folder)]}${byStyleView && !style ? ` · ${looksLabel}` : ""}`
        : `Fantasy ${fantasyIndexLabel(activeFantasyWorld)} · ${byStyleView ? looksLabel : fantasyLayersLine(activeFantasyWorld) || "no frames yet"}`
      : inFantasies && !byStyleView
        ? `${fantasyWorlds.length} ${fantasyWorlds.length === 1 ? "world" : "worlds"} · Locations · Characters · Scenes`
        : byStyleView
        ? style
          ? `Style · ${folder ? folder.name : `every ${SECTION_SINGULAR[view.section].toLowerCase()}`}`
          : folder
            ? `All styles · ${looksLabel}`
            : `By style · ${looksLabel}${view.section === "locations" ? "" : ` · ${sectionLabel.toLowerCase()}`}`
        : folder
          ? `${folder.area ? `${folder.area} · ` : ""}${SECTION_SINGULAR[view.section]}`
          : sectionLabel;
  const headTitle = projectWide ? view.filter === "approved" ? "Promoted for producers" : showArchive ? "Project archive" : "Private frames" : listView
    ? lists.names[listView]
    : inFantasies && activeFantasyWorld
      ? style && byStyleView
        ? style.label
        : folder
          ? fantasyFolderLabel(folder, activeFantasyWorld.name)
          : activeFantasyWorld.name
      : byStyleView
        ? style ? style.label : folder ? folder.name : "All styles"
        : folder ? folder.name : mainCast ? "Main cast" : `All ${sectionLabel.toLowerCase()}`;
  // Under the title: what the open folder or world is about.
  const headNote = listView || projectWide
    ? ""
    : folder
      ? [folder.note, folder.scenes?.length ? `Scenes ${folder.scenes.join(" · ")}` : ""].filter(Boolean).join(" · ")
      : activeFantasyWorld?.note ?? "";
  // With no folder open: the folders as a wall of covers above their frames.
  const wallTiles = useMemo<WallTile[]>(() => {
    if (folder || mainCast || listView || projectWide || showArchive) return [];
    const coverOf = (id: string) => (characters.cast.get(id) ?? index.itemsByFolder.get(id))?.find((item) => !isArchived(item.assetId));
    const counted = (id: string) => inCharacters ? characters.counts.get(id) ?? 0 : folderCounts.get(id) ?? 0;
    if (view.section === "fantasies") {
      if (activeFantasyWorld) {
        return activeFantasyWorld.folders.filter((row) => counted(row.id)).map((row) => ({
          key: row.id, name: fantasyFolderLabel(row, activeFantasyWorld.name), count: counted(row.id), fresh: freshFolders.has(row.id),
          cover: coverOf(row.id), dropId: row.id, go: () => onFolder(row.slug),
        }));
      }
      return fantasyWorlds.filter((world) => world.counts.total).map((world) => ({
        key: world.slug, name: world.name, count: world.counts.total, fresh: world.fresh,
        cover: world.folders.map((row) => coverOf(row.id)).find(Boolean), go: () => onFantasyWorld(world.slug),
      }));
    }
    return navAreas.flatMap((group) => group.folders).filter((row) => counted(row.id)).map((row) => ({
      key: row.id, name: row.name, count: counted(row.id), fresh: freshFolders.has(row.id),
      cover: coverOf(row.id), dropId: row.id, go: () => onFolder(row.slug),
    }));
  }, [folder, mainCast, listView, projectWide, showArchive, characters, index, isArchived, inCharacters, folderCounts, view.section, activeFantasyWorld, fantasyWorlds, freshFolders, onFolder, onFantasyWorld, navAreas]);
  const coverOf = useCallback(
    (id: string) => (characters.cast.get(id) ?? index.itemsByFolder.get(id))?.find((item) => !isArchived(item.assetId)),
    [characters.cast, index.itemsByFolder, isArchived],
  );
  const places = usePlaces({
    section: view.section,
    sectionTotal: sectionCounts[view.section] ?? 0,
    characters: inCharacters ? characters : undefined,
    mainCast,
    showArchive,
    areas: navAreas,
    folder,
    folderCounts: inCharacters ? (showArchive ? characters.discarded : characters.counts) : folderCounts,
    freshFolders,
    fantasyWorlds,
    activeFantasyWorld: activeFantasyWorld?.slug ?? "",
    onFolder,
    onFantasyWorld,
    coverOf,
  });
  // "All" with its covers: the covers are the way in, so the row of names waits
  // until they have scrolled away. Inside a place the row is always there.
  const coversOnly = places.current?.kind === "all" && wallTiles.length > 0;
  // The PDF of the Locations view: its sections, in the order on screen.
  const viewPdfGroups = groups.map((group) => ({
    key: group.key,
    title: group.title ?? `${headTitle}${style ? ` · ${style.label}` : ""}`,
    styleId: group.styleId,
    line: group.line,
    items: group.items,
  }));
  // Where Add frames lands by default: the folder and style on screen, the kind shown.
  const addDefaults = {
    folderId: folder?.id ?? activeFantasyWorld?.folders[0]?.id ?? index.folders.find((row) => row.section === view.section)?.id,
    styleId: style?.id,
    stage: view.kind === "references" ? "concept" as const : view.kind === "stylistic" ? "final" as const : null,
  };

  return (
    <div
      className="rv"
      data-theme={reviewTheme(slug)}
      data-realm={inFantasies ? "fantasies" : undefined}
      data-cast={castLayout}
      data-size={view.size}
      {...fileDrop}
    >
      <StyleTalkContext.Provider value={styleTalk}>
      <>
      <ReviewBar
        title={page.project.title}
        backHref={isOwner && !isPreview ? "/" : undefined}
        sections={index.sections}
        section={view.section}
        sectionCounts={sectionCounts}
        onSection={onSection}
      >
        {isOwner && !isPreview ? (
          <FeedbackButton fresh={stats.fresh} total={stats.likes + stats.dislikes + stats.commented}>{feedbackPanel}</FeedbackButton>
        ) : null}
        {isPreview ? null : bell}
        <SizeSwitch size={view.size} onSize={onSize} />
        <HelpMenu isOwner={isOwner} draftShown={Boolean(shownVersion?.isDraft)} onTour={startTour} />
        <AccountMenu initial={viewerName} label={viewerName}>{account}</AccountMenu>
      </ReviewBar>

      <div className="rv-main">
        {listView || projectWide ? null : (
          <PlaceRow places={places} behindCovers={coversOnly} onDropFrames={isOwner ? onDropFrames : undefined} />
        )}
        {roundMessage ? (
          <div key={roundMessage.key} className="rv-roundmsg" role="status">
            <b>{roundMessage.title}</b>
            {roundMessage.note}
          </div>
        ) : null}

        <main className="rv-content" data-loading={loadingRound ? "" : undefined}>
          <div key={page.versionId ?? "none"} className="rv-fadein">
            <div className="rv-head">
              <div className="rv-head-t">
                <div className="kick">{showArchive && !projectWide ? "Archive · " : ""}{headKick}{!wallTiles.length && visible.length ? ` · ${visible.length} ${visible.length === 1 ? "frame" : "frames"}` : ""}</div>
                <h2>{headTitle}</h2>
                {headNote ? <p className="rv-head-note">{headNote}</p> : null}
              </div>
              <div className="rv-head-tools">
                {stylesOn ? (
                  <StylePicker
                    mediaBase={page.mediaBase}
                    castSheets={Boolean(castLayout)}
                    styles={styleChips}
                    style={style ? view.style : ""}
                    allCount={chipScope.length}
                    onStyle={onStyle}
                    onRemoveStyle={isOwner ? setRemovingStyle : undefined}
                    styleMarks={styleMarks}
                    people={people}
                    onStyleVerdict={canVote ? applyStyleVerdict : undefined}
                    onNewStyle={isOwner ? onNewStyle : undefined}
                  />
                ) : null}
                {isOwner ? (
                  <FilterMenu
                    filter={view.filter}
                    filterCounts={filterCounts}
                    onFilter={onFilter}
                    isOwner={isOwner}
                    directorName={audience.name}
                    draftShown={Boolean(shownVersion?.isDraft)}
                  />
                ) : null}
                {listView || projectWide ? (
                  <button type="button" className="rv-btn" onClick={() => projectWide ? onFilter("all") : onViewList(null)}>
                    <ChevronLeft size={12} />
                    Back to folders
                  </button>
                ) : null}
                <span className="rv-head-sep" />
                <RoundMenu
                  versions={page.versions}
                  shownId={page.versionId}
                  isOwner={isOwner}
                  directorName={audience.name}
                  onPick={onPickRound}
                  actions={isOwner ? [
                    ...(!projectWide && !listView ? [{ label: "Add frames", run: () => setArtDialog({ kind: "add" }) }] : []),
                    ...(shownVersion?.isDraft ? [{ label: "Throw away the next round", run: () => setDiscardSignal((n) => n + 1), danger: true }] : []),
                  ] : []}
                />
                {isOwner && shownVersion ? (
                  <Suspense fallback={null}>
                    <OwnerStrip
                      key={shownVersion.id}
                      activeFilter={projectWide ? view.filter : undefined}
                      onFilter={(filter) => {
                        setViewingList(null);
                        const show = !(projectWide && view.filter === filter);
                        changeView({ projectWide: show, filter: show ? filter : "all", style: "" }, { clear: true });
                      }}
                      saving={Boolean(approvedOverride.size || archivedOverride.size || loadingRound)}
                      slug={slug}
                      shown={shownVersion}
                      current={currentVersion}
                      audience={audience}
                      itemCount={page.items.length}
                      onShowRound={onRound}
                      onToast={toast}
                      hiddenStyles={sendInfo.hiddenStyles}
                      recipients={sendInfo.recipients}
                      discardSignal={discardSignal}
                    />
                  </Suspense>
                ) : null}
                {visible.length ? (
                  <span className="rv-head-pdf">
                    <BookPdf
                      kind={byStyleView ? "styles" : "view"}
                      title={page.project.title}
                      round={shownVersion?.label ?? ""}
                      groups={viewPdfGroups}
                      active={viewPdfGroups[0]?.key ?? ""}
                      archived={isArchived}
                      onToast={toast}
                      viewName={`${headTitle}${style ? ` ${style.label}` : ""}`}
                    />
                  </span>
                ) : null}
              </div>
            </div>
            {wallTiles.length ? (
              <LivingWall tiles={wallTiles} mediaBase={page.mediaBase} onDropFrames={isOwner ? onDropFrames : undefined} />
            ) : null}
            {coversOnly ? <PlacesExtra places={places} section={view.section} onDropFrames={isOwner ? onDropFrames : undefined} onNewFolder={isOwner ? onNewFolder : undefined} /> : null}
            {isOwner && style && recipeByStyle.get(style.id) ? (
              <ReviewRecipe name={style.label} line={style.line} recipes={recipeByStyle.get(style.id)!.recipes} />
            ) : null}

            {visible.length === 0 ? (
              <div className="rv-empty">
                <b>{scopeEmpty ? "No frames here yet" : "Nothing to show"}</b>
                {scopeEmpty
                  ? `${headTitle}${style ? ` · ${style.label}` : ""} · ${shownVersion?.label ?? ""}`
                  : "No frame matches this filter"}
                {!scopeEmpty ? (
                  <div style={{ marginTop: 16 }}>
                    <button type="button" className="rv-btn" onClick={() => { onFilter("all"); if (view.kind !== "all") onKind("all"); }}>Show all frames</button>
                  </div>
                ) : isOwner ? (
                  <div style={{ marginTop: 16 }}>
                    <button type="button" className="rv-btn" onClick={() => setArtDialog({ kind: "add" })}><Plus size={12} /> Add frames here</button>
                  </div>
                ) : null}
              </div>
            ) : (
              <Grid
                groups={groups}
                castLayout={castLayout}
                marks={marks}
                people={people}
                selected={selected}
                mediaBase={page.mediaBase}
                canVote={canVote}
                isOwner={isOwner}
                approving={approving}
                size={view.size}
                targetRef={targetRef}
                onAct={onAct}
                onOpen={openFrame}
                onToggle={toggleSelect}
                onRange={rangeSelect}
                onBox={boxSelect}
                onClear={clearSelection}
                onSelectGroup={groups.length > 1 ? selectMany : undefined}
                styleMarks={styleMarks}
                styleCopy={isOwner ? styleCopy : undefined}
                onStyleVerdict={canVote ? applyStyleVerdict : undefined}
                styleNames={styleNames}
                onDragFrames={isOwner ? onDragFrames : undefined}
                onDragEnd={isOwner ? onDragEnd : undefined}
              />
            )}
            {!(listView || projectWide) ? <NextDoor places={places} mediaBase={page.mediaBase} /> : null}
          </div>
        </main>
      </div>
      </>

      {selected.size > 0 ? (
        <BulkBar
          isOwner={isOwner}
          count={selected.size}
          canVote={canVote}
          onLike={() => applyVerdict(selectedIds, "like")}
          onDislike={() => applyVerdict(selectedIds, "dislike")}
          onApprove={approving && !showArchive ? () => applyApprove(selectedIds) : undefined}
          allApproved={approving && selectedIds.every((id) => isApproved(id))}
          onArchive={approving && !selectedIds.some((id) => index.byAsset.get(id)?.galleryArchived) ? () => applyArchive(selectedIds) : undefined}
          allArchived={isOwner && selectedIds.every((id) => isArchived(id))}
          onComment={commentAll}
          onDownload={() => downloadFrames(reviewBase(), selectedIds)}
          onClear={clearSelection}
          composeSignal={composeSignal}
          ownerTools={
            isOwner ? (
              <Suspense fallback={null}>
                <BulkOwnerTools
                  slug={slug}
                  itemIds={selectedItemIds}
                  codes={selectedCodes}
                  folders={index.folders}
                  shown={shownVersion}
                  current={currentVersion}
                  audience={audience}
                  onDone={clearSelection}
                  onToast={toast}
                />
              </Suspense>
            ) : undefined
          }
        />
      ) : null}

      {/* The bulk bar takes the bottom edge while frames are selected. */}
      {isOwner && !openItem && selected.size === 0 ? (
        <Suspense fallback={null}>
          <ListsDock lists={lists} viewing={listView} codeOf={codeOf} onRename={renameList} onView={onViewList} onToast={toast} />
        </Suspense>
      ) : null}

      {isOwner && removingStyle ? (
        <Suspense fallback={null}>
          <RemoveStyleDialog
            slug={slug}
            style={removingStyle}
            shown={shownVersion}
            current={currentVersion}
            audience={audience}
            onClose={() => setRemovingStyle(null)}
            onToast={toast}
          />
        </Suspense>
      ) : null}

      {isPreview && !openItem ? (
        <div className="rv-preview" role="status">
          <span>You&apos;re seeing what {audience.name} sees</span>
          <button type="button" className="rv-btn" onClick={exitPreview}>Exit</button>
        </div>
      ) : null}

      {openItem ? (
        <Suspense fallback={null}>
          <Lightbox
            slug={slug}
            item={openItem}
            position={openPosition}
            total={lightboxIds.length}
            prev={openPosition > 0 ? index.byAsset.get(lightboxIds[openPosition - 1]!) : undefined}
            next={openPosition < lightboxIds.length - 1 ? index.byAsset.get(lightboxIds[openPosition + 1]!) : undefined}
            mediaBase={page.mediaBase}
            folderName={index.folderById.get(openItem.folderId)?.name ?? ""}
            styleLabel={stylesOn ? page.styles.find((row) => row.id === openItem.styleId)?.label : undefined}
            sectionLabel={SECTION_SINGULAR[index.folderById.get(openItem.folderId)?.section ?? view.section]}
            roundLabel={shownVersion?.label}
            mine={mineOf(openItem.assetId)}
            verdicts={openVerdicts}
            people={people}
            canVote={canVote}
            isOwner={isOwner}
            viewerName={viewerName}
            viewerWho={me?.who}
            lists={isOwner ? lists : undefined}
            onList={isOwner ? (key) => toggleList(key, [openItem.assetId]) : undefined}
            focusComment={lightbox.focus}
            onVerdict={(verdict) => applyVerdict([openItem.assetId], verdict)}
            archived={isOwner ? isArchived(openItem.assetId) : undefined}
            onArchive={approving && !openItem.galleryArchived ? () => { applyArchive([openItem.assetId]); closeFrame(); } : undefined}
            approved={approving ? isApproved(openItem.assetId) : undefined}
            onApprove={approving && !isArchived(openItem.assetId) ? () => applyApprove([openItem.assetId]) : undefined}
            onNav={navFrame}
            onClose={closeFrame}
            onDownload={() => downloadFrames(reviewBase(), [openItem.assetId])}
            onToast={toast}
          />
        </Suspense>
      ) : null}

      {flashes.map((row) => (
        <div
          key={row.key}
          className={`rv-flash ${row.tone === "plain" ? "" : row.tone}`}
          style={{ left: row.x, top: row.y, ...(row.color ? { "--c": row.color } : {}) } as React.CSSProperties}
        >
          {row.label}
        </div>
      ))}
      {toasts.length ? (
        <div className="rv-toasts" role="status">
          {toasts.map((row) => (
            <div key={row.key} className={`rv-toast${row.error ? " err" : ""}${row.action ? " act" : ""}`}>
              {row.text}
              {row.action ? (
                <button type="button" onClick={() => { dismissToast(row.key); row.action!.run(); }}>{row.action.label}</button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {isOwner && fileOver && !artDialog ? (
        <div className="rv-filedrop" aria-hidden="true">
          <b>Drop to add frames</b>
          <span>{folder ? folder.name : `${sectionLabel}`}{style ? ` · ${style.label}` : ""}</span>
        </div>
      ) : null}

      {isOwner && artDialog ? (
        <Suspense fallback={null}>
          {artDialog.kind === "folder" ? (
            <NewFolderDialog slug={slug} section={view.section} folders={index.folders} onClose={closeArtDialog} onCreated={onFolderCreated} onToast={toast} />
          ) : artDialog.kind === "style" ? (
            <NewStyleDialog slug={slug} onClose={closeArtDialog} onCreated={onStyleCreated} onToast={toast} />
          ) : (
            <AddFramesDialog
              slug={slug}
              mediaBase={page.mediaBase}
              folders={index.folders}
              styles={page.styles}
              folderId={addDefaults.folderId}
              styleId={artDialog.styleId ?? addDefaults.styleId}
              stage={addDefaults.stage}
              roundLabel={page.versions.find((row) => row.isDraft)?.label}
              files={artDialog.files}
              onClose={closeArtDialog}
              onToast={toast}
            />
          )}
        </Suspense>
      ) : null}

      {touring ? <Tour steps={tourSteps} onClose={endTour} /> : null}
      </StyleTalkContext.Provider>

      {lostAccess ? (
        <div className="rv-dialog-back">
          <div className="rv-pop rv-dialog">
            <h4>Signed out</h4>
            <p>This account cannot open the review any more. Sign in again to keep looking.</p>
            <div className="row">
              <button type="button" className="rv-btn solid" onClick={() => window.location.reload()}>Sign in again</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
