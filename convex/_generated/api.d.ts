/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as actor from "../actor.js";
import type * as agentAssets from "../agentAssets.js";
import type * as agentDescriptionText from "../agentDescriptionText.js";
import type * as agentDescriptions from "../agentDescriptions.js";
import type * as agentInstructions from "../agentInstructions.js";
import type * as agentPreview from "../agentPreview.js";
import type * as agentPreviewData from "../agentPreviewData.js";
import type * as agentTokens from "../agentTokens.js";
import type * as agent_ingest from "../agent_ingest.js";
import type * as assetArchiveCore from "../assetArchiveCore.js";
import type * as assetClassifications from "../assetClassifications.js";
import type * as assetComments from "../assetComments.js";
import type * as assetHashes from "../assetHashes.js";
import type * as assetKeywords from "../assetKeywords.js";
import type * as assetPackHelpers from "../assetPackHelpers.js";
import type * as assetPacks from "../assetPacks.js";
import type * as assetReview from "../assetReview.js";
import type * as assetShelves from "../assetShelves.js";
import type * as assetVisibility from "../assetVisibility.js";
import type * as assets from "../assets.js";
import type * as authz from "../authz.js";
import type * as bookmarkHelpers from "../bookmarkHelpers.js";
import type * as bookmarkSaves from "../bookmarkSaves.js";
import type * as bookmarks from "../bookmarks.js";
import type * as characterValidators from "../characterValidators.js";
import type * as characters from "../characters.js";
import type * as cinemaInspiration from "../cinemaInspiration.js";
import type * as cinematicShots from "../cinematicShots.js";
import type * as collectionCleanup from "../collectionCleanup.js";
import type * as contentHash from "../contentHash.js";
import type * as crons from "../crons.js";
import type * as decisionGemini from "../decisionGemini.js";
import type * as designExtensionSaves from "../designExtensionSaves.js";
import type * as designInspirations from "../designInspirations.js";
import type * as designSaveHelpers from "../designSaveHelpers.js";
import type * as designSaveTemplates from "../designSaveTemplates.js";
import type * as editJobs from "../editJobs.js";
import type * as editRunner from "../editRunner.js";
import type * as extensionHistory from "../extensionHistory.js";
import type * as files from "../files.js";
import type * as folderHelpers from "../folderHelpers.js";
import type * as folders from "../folders.js";
import type * as frameMarks from "../frameMarks.js";
import type * as galleryAssetResults from "../galleryAssetResults.js";
import type * as galleryPresets from "../galleryPresets.js";
import type * as generationLineage from "../generationLineage.js";
import type * as guestAccess from "../guestAccess.js";
import type * as helpers from "../helpers.js";
import type * as heroRendition from "../heroRendition.js";
import type * as heroRenditionData from "../heroRenditionData.js";
import type * as http from "../http.js";
import type * as imageDimensions from "../imageDimensions.js";
import type * as inbox from "../inbox.js";
import type * as inboxValidators from "../inboxValidators.js";
import type * as ingest from "../ingest.js";
import type * as ingest_failures from "../ingest_failures.js";
import type * as inspiration from "../inspiration.js";
import type * as inspirationDispatch from "../inspirationDispatch.js";
import type * as inspirationMedia from "../inspirationMedia.js";
import type * as inspirationPrivate from "../inspirationPrivate.js";
import type * as inspirationPrivateNode from "../inspirationPrivateNode.js";
import type * as inspirationValidators from "../inspirationValidators.js";
import type * as inventoryExport from "../inventoryExport.js";
import type * as lockedPromptValidators from "../lockedPromptValidators.js";
import type * as lockedPrompts from "../lockedPrompts.js";
import type * as membershipAudit from "../membershipAudit.js";
import type * as menuFilterCounts from "../menuFilterCounts.js";
import type * as menuFilters from "../menuFilters.js";
import type * as midjourneySrefs from "../midjourneySrefs.js";
import type * as mjImageEditValidators from "../mjImageEditValidators.js";
import type * as mjImageEditWriter from "../mjImageEditWriter.js";
import type * as mjImageEdits from "../mjImageEdits.js";
import type * as mjProfiles from "../mjProfiles.js";
import type * as mjQueue from "../mjQueue.js";
import type * as mjQueueValidators from "../mjQueueValidators.js";
import type * as mjQuickRunner from "../mjQuickRunner.js";
import type * as mjQuickRuns from "../mjQuickRuns.js";
import type * as mjThreadChat from "../mjThreadChat.js";
import type * as mjThreads from "../mjThreads.js";
import type * as moodboardValidators from "../moodboardValidators.js";
import type * as moodboards from "../moodboards.js";
import type * as newspaper from "../newspaper.js";
import type * as newspaperValidators from "../newspaperValidators.js";
import type * as notifications from "../notifications.js";
import type * as perceptualHash from "../perceptualHash.js";
import type * as pictureJudgments from "../pictureJudgments.js";
import type * as projectIndex from "../projectIndex.js";
import type * as projectValidators from "../projectValidators.js";
import type * as projects from "../projects.js";
import type * as promptEditRunner from "../promptEditRunner.js";
import type * as promptGrid from "../promptGrid.js";
import type * as promptGridValidators from "../promptGridValidators.js";
import type * as prompts from "../prompts.js";
import type * as providerCredentials from "../providerCredentials.js";
import type * as providerVault from "../providerVault.js";
import type * as publicCollectionCounts from "../publicCollectionCounts.js";
import type * as publicSurface from "../publicSurface.js";
import type * as r2 from "../r2.js";
import type * as r2_store from "../r2_store.js";
import type * as r2_url from "../r2_url.js";
import type * as review from "../review.js";
import type * as reviewCacheCore from "../reviewCacheCore.js";
import type * as reviewMail from "../reviewMail.js";
import type * as reviewValidators from "../reviewValidators.js";
import type * as runs from "../runs.js";
import type * as searchJudge from "../searchJudge.js";
import type * as searchVerify from "../searchVerify.js";
import type * as searchVerifyJev from "../searchVerifyJev.js";
import type * as semanticIndex from "../semanticIndex.js";
import type * as semanticSearch from "../semanticSearch.js";
import type * as semanticStorage from "../semanticStorage.js";
import type * as shelfClassify from "../shelfClassify.js";
import type * as showcase from "../showcase.js";
import type * as skillMigration from "../skillMigration.js";
import type * as skills from "../skills.js";
import type * as socialPublicationValidators from "../socialPublicationValidators.js";
import type * as socialPublications from "../socialPublications.js";
import type * as sparkCardValidators from "../sparkCardValidators.js";
import type * as sparkCards from "../sparkCards.js";
import type * as sparkMusic from "../sparkMusic.js";
import type * as stacks from "../stacks.js";
import type * as stories from "../stories.js";
import type * as storyValidators from "../storyValidators.js";
import type * as storybooks from "../storybooks.js";
import type * as styleFrames from "../styleFrames.js";
import type * as styleRecipes from "../styleRecipes.js";
import type * as swipe from "../swipe.js";
import type * as swipeInboxCore from "../swipeInboxCore.js";
import type * as swipeRun from "../swipeRun.js";
import type * as tagClassify from "../tagClassify.js";
import type * as tagFilters from "../tagFilters.js";
import type * as tags from "../tags.js";
import type * as taskValidators from "../taskValidators.js";
import type * as tasks from "../tasks.js";
import type * as telegram from "../telegram.js";
import type * as telegramLogin from "../telegramLogin.js";
import type * as thumbnailBackfill from "../thumbnailBackfill.js";
import type * as thumbnails from "../thumbnails.js";
import type * as userTags from "../userTags.js";
import type * as users from "../users.js";
import type * as validators from "../validators.js";
import type * as videoRefs from "../videoRefs.js";
import type * as worldCore from "../worldCore.js";
import type * as worldCounts from "../worldCounts.js";
import type * as worldPage from "../worldPage.js";
import type * as worldSoundtracks from "../worldSoundtracks.js";
import type * as worldStyleValidators from "../worldStyleValidators.js";
import type * as worldStyles from "../worldStyles.js";
import type * as worlds from "../worlds.js";
import type * as writerBrief from "../writerBrief.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  actor: typeof actor;
  agentAssets: typeof agentAssets;
  agentDescriptionText: typeof agentDescriptionText;
  agentDescriptions: typeof agentDescriptions;
  agentInstructions: typeof agentInstructions;
  agentPreview: typeof agentPreview;
  agentPreviewData: typeof agentPreviewData;
  agentTokens: typeof agentTokens;
  agent_ingest: typeof agent_ingest;
  assetArchiveCore: typeof assetArchiveCore;
  assetClassifications: typeof assetClassifications;
  assetComments: typeof assetComments;
  assetHashes: typeof assetHashes;
  assetKeywords: typeof assetKeywords;
  assetPackHelpers: typeof assetPackHelpers;
  assetPacks: typeof assetPacks;
  assetReview: typeof assetReview;
  assetShelves: typeof assetShelves;
  assetVisibility: typeof assetVisibility;
  assets: typeof assets;
  authz: typeof authz;
  bookmarkHelpers: typeof bookmarkHelpers;
  bookmarkSaves: typeof bookmarkSaves;
  bookmarks: typeof bookmarks;
  characterValidators: typeof characterValidators;
  characters: typeof characters;
  cinemaInspiration: typeof cinemaInspiration;
  cinematicShots: typeof cinematicShots;
  collectionCleanup: typeof collectionCleanup;
  contentHash: typeof contentHash;
  crons: typeof crons;
  decisionGemini: typeof decisionGemini;
  designExtensionSaves: typeof designExtensionSaves;
  designInspirations: typeof designInspirations;
  designSaveHelpers: typeof designSaveHelpers;
  designSaveTemplates: typeof designSaveTemplates;
  editJobs: typeof editJobs;
  editRunner: typeof editRunner;
  extensionHistory: typeof extensionHistory;
  files: typeof files;
  folderHelpers: typeof folderHelpers;
  folders: typeof folders;
  frameMarks: typeof frameMarks;
  galleryAssetResults: typeof galleryAssetResults;
  galleryPresets: typeof galleryPresets;
  generationLineage: typeof generationLineage;
  guestAccess: typeof guestAccess;
  helpers: typeof helpers;
  heroRendition: typeof heroRendition;
  heroRenditionData: typeof heroRenditionData;
  http: typeof http;
  imageDimensions: typeof imageDimensions;
  inbox: typeof inbox;
  inboxValidators: typeof inboxValidators;
  ingest: typeof ingest;
  ingest_failures: typeof ingest_failures;
  inspiration: typeof inspiration;
  inspirationDispatch: typeof inspirationDispatch;
  inspirationMedia: typeof inspirationMedia;
  inspirationPrivate: typeof inspirationPrivate;
  inspirationPrivateNode: typeof inspirationPrivateNode;
  inspirationValidators: typeof inspirationValidators;
  inventoryExport: typeof inventoryExport;
  lockedPromptValidators: typeof lockedPromptValidators;
  lockedPrompts: typeof lockedPrompts;
  membershipAudit: typeof membershipAudit;
  menuFilterCounts: typeof menuFilterCounts;
  menuFilters: typeof menuFilters;
  midjourneySrefs: typeof midjourneySrefs;
  mjImageEditValidators: typeof mjImageEditValidators;
  mjImageEditWriter: typeof mjImageEditWriter;
  mjImageEdits: typeof mjImageEdits;
  mjProfiles: typeof mjProfiles;
  mjQueue: typeof mjQueue;
  mjQueueValidators: typeof mjQueueValidators;
  mjQuickRunner: typeof mjQuickRunner;
  mjQuickRuns: typeof mjQuickRuns;
  mjThreadChat: typeof mjThreadChat;
  mjThreads: typeof mjThreads;
  moodboardValidators: typeof moodboardValidators;
  moodboards: typeof moodboards;
  newspaper: typeof newspaper;
  newspaperValidators: typeof newspaperValidators;
  notifications: typeof notifications;
  perceptualHash: typeof perceptualHash;
  pictureJudgments: typeof pictureJudgments;
  projectIndex: typeof projectIndex;
  projectValidators: typeof projectValidators;
  projects: typeof projects;
  promptEditRunner: typeof promptEditRunner;
  promptGrid: typeof promptGrid;
  promptGridValidators: typeof promptGridValidators;
  prompts: typeof prompts;
  providerCredentials: typeof providerCredentials;
  providerVault: typeof providerVault;
  publicCollectionCounts: typeof publicCollectionCounts;
  publicSurface: typeof publicSurface;
  r2: typeof r2;
  r2_store: typeof r2_store;
  r2_url: typeof r2_url;
  review: typeof review;
  reviewCacheCore: typeof reviewCacheCore;
  reviewMail: typeof reviewMail;
  reviewValidators: typeof reviewValidators;
  runs: typeof runs;
  searchJudge: typeof searchJudge;
  searchVerify: typeof searchVerify;
  searchVerifyJev: typeof searchVerifyJev;
  semanticIndex: typeof semanticIndex;
  semanticSearch: typeof semanticSearch;
  semanticStorage: typeof semanticStorage;
  shelfClassify: typeof shelfClassify;
  showcase: typeof showcase;
  skillMigration: typeof skillMigration;
  skills: typeof skills;
  socialPublicationValidators: typeof socialPublicationValidators;
  socialPublications: typeof socialPublications;
  sparkCardValidators: typeof sparkCardValidators;
  sparkCards: typeof sparkCards;
  sparkMusic: typeof sparkMusic;
  stacks: typeof stacks;
  stories: typeof stories;
  storyValidators: typeof storyValidators;
  storybooks: typeof storybooks;
  styleFrames: typeof styleFrames;
  styleRecipes: typeof styleRecipes;
  swipe: typeof swipe;
  swipeInboxCore: typeof swipeInboxCore;
  swipeRun: typeof swipeRun;
  tagClassify: typeof tagClassify;
  tagFilters: typeof tagFilters;
  tags: typeof tags;
  taskValidators: typeof taskValidators;
  tasks: typeof tasks;
  telegram: typeof telegram;
  telegramLogin: typeof telegramLogin;
  thumbnailBackfill: typeof thumbnailBackfill;
  thumbnails: typeof thumbnails;
  userTags: typeof userTags;
  users: typeof users;
  validators: typeof validators;
  videoRefs: typeof videoRefs;
  worldCore: typeof worldCore;
  worldCounts: typeof worldCounts;
  worldPage: typeof worldPage;
  worldSoundtracks: typeof worldSoundtracks;
  worldStyleValidators: typeof worldStyleValidators;
  worldStyles: typeof worldStyles;
  worlds: typeof worlds;
  writerBrief: typeof writerBrief;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  r2: import("@convex-dev/r2/_generated/component.js").ComponentApi<"r2">;
};
