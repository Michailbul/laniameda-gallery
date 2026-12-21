import { v } from "convex/values";

export const pillarValidator = v.string();

export const optionalPillarValidator = v.optional(pillarValidator);

export const promptTypeValidator = v.optional(v.union(
  v.literal("image_gen"),
  v.literal("video_gen"),
  v.literal("ui_design"),
  v.literal("cinematic"),
  v.literal("ugc_ad"),
  v.literal("workflow"),
  v.literal("component_prompt"),
  v.literal("page_prompt"),
  v.literal("other"),
));

export const generationTypeValidator = v.optional(v.union(
  v.literal("image_gen"),
  v.literal("video_gen"),
  v.literal("ui_design"),
  v.literal("workflow"),
  v.literal("other"),
));

export const modelProviderValidator = v.optional(v.union(
  v.literal("openai"),
  v.literal("anthropic"),
  v.literal("google"),
  v.literal("xai"),
  v.literal("meta"),
  v.literal("flux"),
  v.literal("midjourney"),
  v.literal("runway"),
  v.literal("other"),
));

export const workflowTypeValidator = v.optional(v.union(
  v.literal("component_prompt"),
  v.literal("page_prompt"),
  v.literal("system_prompt"),
  v.literal("asset_recipe"),
  v.literal("other"),
));

export const promptSectionsValidator = v.optional(v.object({
  finalPrompt: v.string(),
  negativePrompt: v.optional(v.string()),
  generationNotes: v.optional(v.string()),
}));

const creatorsPromptProfileValidator = v.object({
  pillar: v.literal("creators"),
  subjectType: v.optional(v.union(
    v.literal("person"),
    v.literal("couple"),
    v.literal("group"),
    v.literal("character"),
    v.literal("other"),
  )),
  framing: v.optional(v.union(
    v.literal("close_up"),
    v.literal("medium"),
    v.literal("full_body"),
    v.literal("wide"),
    v.literal("other"),
  )),
  cameraAngle: v.optional(v.union(
    v.literal("eye_level"),
    v.literal("high_angle"),
    v.literal("low_angle"),
    v.literal("overhead"),
    v.literal("dutch"),
    v.literal("other"),
  )),
  lighting: v.optional(v.union(
    v.literal("studio"),
    v.literal("natural"),
    v.literal("golden_hour"),
    v.literal("neon"),
    v.literal("dramatic"),
    v.literal("soft"),
    v.literal("other"),
  )),
  mood: v.optional(v.union(
    v.literal("editorial"),
    v.literal("luxury"),
    v.literal("casual"),
    v.literal("futuristic"),
    v.literal("cinematic"),
    v.literal("other"),
  )),
});

const designsPromptProfileValidator = v.object({
  pillar: v.literal("designs"),
  targetType: v.optional(v.union(
    v.literal("landing_page"),
    v.literal("website"),
    v.literal("dashboard"),
    v.literal("mobile_app"),
    v.literal("component"),
    v.literal("design_system"),
    v.literal("other"),
  )),
  style: v.optional(v.union(
    v.literal("minimal"),
    v.literal("editorial"),
    v.literal("brutalist"),
    v.literal("neobrutalism"),
    v.literal("glassmorphism"),
    v.literal("retro"),
    v.literal("corporate"),
    v.literal("other"),
  )),
  platform: v.optional(v.union(
    v.literal("web"),
    v.literal("ios"),
    v.literal("android"),
    v.literal("cross_platform"),
    v.literal("other"),
  )),
  workflowType: workflowTypeValidator,
});

const dumpPromptProfileValidator = v.object({
  pillar: v.literal("dump"),
  note: v.optional(v.string()),
});

export const promptProfileValidator = v.optional(v.union(
  creatorsPromptProfileValidator,
  designsPromptProfileValidator,
  dumpPromptProfileValidator,
));

export const tagCategoryValidator = v.optional(v.union(
  v.literal("model_name"),
  v.literal("style"),
  v.literal("content_type"),
  v.literal("platform"),
  v.literal("color"),
  v.literal("camera_angle"),
  v.literal("lighting"),
  v.literal("composition"),
  v.literal("car_make"),
  v.literal("car_model"),
  v.literal("car_angle"),
  v.literal("environment"),
  v.literal("design_style"),
  v.literal("design_type"),
  v.literal("workflow_type"),
  v.literal("component_type"),
  // Motion design facets: the Motion tab filters on these four.
  v.literal("motion_technique"),
  v.literal("motion_format"),
  v.literal("motion_tool"),
  v.literal("motion_feel"),
  v.literal("custom"),
));

// Who wrote an asset's agentDescription: an agent at save time, or the
// automatic enrichment pass (convex/agentDescriptions.ts).
export const agentDescriptionSourceValidator = v.union(
  v.literal("agent"),
  v.literal("auto"),
);

export const tagSourceValidator = v.optional(v.union(
  v.literal("user"),
  v.literal("agent"),
  v.literal("system"),
));

export const typedTagInputValidator = v.object({
  name: v.string(),
  category: tagCategoryValidator,
  pillar: optionalPillarValidator,
  source: tagSourceValidator,
});

export const designInspirationTypeValidator = v.union(
  v.literal("website"),
  v.literal("landing_page"),
  v.literal("dashboard"),
  v.literal("component"),
  v.literal("mobile_app"),
  v.literal("motion"),
  v.literal("branding"),
  v.literal("asset_pack"),
  v.literal("other"),
);

export const designCaptureKindValidator = v.union(
  v.literal("website"),
  v.literal("image"),
  v.literal("component"),
  v.literal("tutorial"),
);

export const designSaveIntentValidator = v.union(
  v.literal("utility"),
  v.literal("inspiration"),
  v.literal("component"),
  v.literal("tutorial"),
);

export const designPlatformValidator = v.optional(v.union(
  v.literal("web"),
  v.literal("ios"),
  v.literal("android"),
  v.literal("cross_platform"),
  v.literal("other"),
));

export const designInspirationStatusValidator = v.optional(v.union(
  v.literal("active"),
  v.literal("archived"),
));

export const designSaveTemplateDefaultsValidator = v.object({
  captureKind: v.optional(designCaptureKindValidator),
  saveIntent: v.optional(designSaveIntentValidator),
  inspirationType: v.optional(designInspirationTypeValidator),
  platform: designPlatformValidator,
  workflowType: workflowTypeValidator,
  tagNames: v.optional(v.array(v.string())),
});

const storedAssetRoleValueValidator = v.union(
  v.literal("generated_output"),
  v.literal("reference"),
  v.literal("inspiration_capture"),
  v.literal("skill_example"),
  v.literal("cinema_frame"),
  // Preview image of a saved social post; its post lives on the bookmark row.
  v.literal("bookmark"),
  v.literal("other"),
);

// Stored media can never regain the retired Workflow example role.
export const storedAssetRoleValidator = v.optional(storedAssetRoleValueValidator);
// Historical agent inputs remain compatible, normalized before any write.
export const assetRoleValidator = v.optional(v.union(
  storedAssetRoleValueValidator,
  v.literal("workflow_asset"),
));

// Social post bookmarks. "x" = a post on x.com / twitter.com. New platforms
// join the union; the row shape stays the same.
export const bookmarkPlatformValidator = v.union(v.literal("x"));

export const bookmarkMediaValidator = v.object({
  kind: v.union(v.literal("image"), v.literal("video"), v.literal("gif")),
  // Full-size image, or the video's poster frame.
  url: v.string(),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  alt: v.optional(v.string()),
});

export const bookmarkQuotedPostValidator = v.object({
  url: v.optional(v.string()),
  authorName: v.optional(v.string()),
  authorHandle: v.optional(v.string()),
  text: v.optional(v.string()),
});

export const bookmarkMetricsValidator = v.object({
  replies: v.optional(v.number()),
  reposts: v.optional(v.number()),
  likes: v.optional(v.number()),
  bookmarks: v.optional(v.number()),
  views: v.optional(v.number()),
});

// The post as captured from the page. Everything here is source metadata,
// never the owner's own words (those go in `userNote`).
export const bookmarkPostFields = {
  platform: bookmarkPlatformValidator,
  // Platform post id (the numeric status id on X).
  externalId: v.string(),
  // Canonical permalink: https://x.com/<handle>/status/<id>.
  url: v.string(),
  authorName: v.optional(v.string()),
  authorHandle: v.optional(v.string()),
  authorAvatarUrl: v.optional(v.string()),
  authorVerified: v.optional(v.boolean()),
  text: v.optional(v.string()),
  lang: v.optional(v.string()),
  postedAt: v.optional(v.number()),
  media: v.array(bookmarkMediaValidator),
  quotedPost: v.optional(bookmarkQuotedPostValidator),
  metrics: v.optional(bookmarkMetricsValidator),
};

// What gallery results carry for a bookmark-backed asset, so the grid can
// render it as a post card without a second query.
export const bookmarkSummaryValidator = v.object({
  _id: v.id("bookmarks"),
  ...bookmarkPostFields,
  userNote: v.optional(v.string()),
  savedAt: v.number(),
});

// Cinema metadata — used by the cinema-inspiration pillar. Frames have no prompt;
// the metadata describes the source film and any cinematographic notes (manual or
// agent-generated). All fields optional except movieTitle, which is the only hard
// requirement at ingest time.
export const cinemaMetadataValidator = v.optional(
  v.object({
    movieTitle: v.string(),
    director: v.optional(v.string()),
    year: v.optional(v.number()),
    scene: v.optional(v.string()),
    timecode: v.optional(v.string()),
    cinematographer: v.optional(v.string()),
    lens: v.optional(v.string()),
    aperture: v.optional(v.string()),
    composition: v.optional(v.string()),
    lighting: v.optional(v.string()),
    cameraMovement: v.optional(v.string()),
    colorPalette: v.optional(v.string()),
    mood: v.optional(v.string()),
    agentDescription: v.optional(v.string()),
    annotatedAssetId: v.optional(v.id("assets")),
  }),
);

// What a Midjourney job was made with, saved by the extension next to the asset.
// The full prompt lives on the linked prompt row. Read through getGalleryAsset
// only: grid queries do not carry it.
export const midjourneyMetadataFields = v.object({
  jobId: v.string(),
  jobUrl: v.string(),
  tileIndex: v.optional(v.number()),
  // Every --profile code, moodboards and taste profiles alike. `id` is
  // Midjourney's stable id: a moodboard's code changes as the board is edited.
  personalization: v.array(
    v.object({
      code: v.string(),
      type: v.union(v.literal("moodboard"), v.literal("profile"), v.literal("unknown")),
      name: v.optional(v.string()),
      id: v.optional(v.string()),
    }),
  ),
  aspectRatio: v.optional(v.string()),
  stylize: v.optional(v.number()),
  chaos: v.optional(v.number()),
  raw: v.optional(v.boolean()),
  version: v.optional(v.string()),
  seed: v.optional(v.string()),
  hd: v.optional(v.boolean()),
  speed: v.optional(v.string()),
  no: v.optional(v.array(v.string())),
  // Everything else in the command, verbatim: --sref 123, --weird 20, --oref …
  otherFlags: v.optional(v.array(v.string())),
});
export const midjourneyMetadataValidator = v.optional(midjourneyMetadataFields);

export const ingestSourceValidator = v.optional(v.union(
  v.literal("api"),
  v.literal("agent"),
  v.literal("telegram"),
  v.literal("manual"),
  v.literal("import"),
));

export const lineageRoleValidator = v.union(
  v.literal("starting_image_prompt"),
  v.literal("starting_image_asset"),
  v.literal("style_reference"),
  v.literal("motion_reference"),
  v.literal("upscale_source"),
  v.literal("variation_source"),
  v.literal("edit_source"),
  v.literal("other"),
);

export const semanticSourceTypeValidator = v.union(
  v.literal("asset"),
  v.literal("prompt"),
  v.literal("designInspiration"),
  // A native Skill, embedded on its words only.
  v.literal("skill"),
);

export const semanticModalityValidator = v.union(
  v.literal("multimodal_image"),
  v.literal("text_only"),
);

export const semanticFailureStatusValidator = v.union(
  v.literal("pending"),
  v.literal("resolved"),
);

export const agentTokenScopeValidator = v.union(
  v.literal("gallery:read"),
  v.literal("gallery:write"),
  v.literal("gallery:delete"),
  // Narrow inspiration tokens (lib/agent-scopes.ts). capture: register a
  // reference, attach private originals and read that source back; nothing
  // else in the gallery. adapt: read the inspiration library and propose,
  // post versions and dispatch only for the token's own worlds.
  v.literal("inspiration:capture"),
  v.literal("inspiration:adapt"),
  // Guest reader (lib/guest-access.ts): read-only, limited to the token's
  // allowedRootIds shelves; never a world, never a write. Minted by the owner
  // with scripts/guest-token.ts, never through OAuth or the /agents form.
  v.literal("guest:read"),
);

/** A stored grid rendition of an image (lib/card-thumbnail.ts ThumbVariant). */
export const thumbVariantValidator = v.object({
  width: v.number(),
  height: v.number(),
  size: v.number(),
  r2Key: v.string(),
});

export const shotBlockKindValidator = v.union(
  v.literal("scene"),
  v.literal("location"),
  v.literal("character"),
  v.literal("object"),
);

export const shotCardValidator = v.object({
  title: v.string(),
  shotName: v.optional(v.string()),
  blockKind: v.optional(shotBlockKindValidator),
  basePrompt: v.string(),
  updatedAt: v.number(),
});

// Full raw asset document shape (schema.assets + system fields). Keep in sync
// with convex/schema.ts. Return validators that hand back raw asset docs MUST
// use this — hand-copied subsets have already rejected renamed/pinned assets
// at the validation layer because they omitted newer columns.
export const assetDocValidator = v.object({
  _id: v.id("assets"),
  _creationTime: v.number(),
  ownerUserId: v.optional(v.string()),
  name: v.optional(v.string()),
  orderPriority: v.optional(v.number()),
  pinnedAt: v.optional(v.number()),
  kind: v.union(v.literal("image"), v.literal("video")),
  storageId: v.optional(v.id("_storage")),
  thumbStorageId: v.optional(v.id("_storage")),
  r2Key: v.optional(v.string()),
  r2Bucket: v.optional(v.string()),
  thumbR2Key: v.optional(v.string()),
  thumbR2Bucket: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
  fileName: v.optional(v.string()),
  description: v.optional(v.string()),
  agentDescription: v.optional(v.string()),
  agentDescriptionSource: v.optional(agentDescriptionSourceValidator),
  agentDescribedAt: v.optional(v.number()),
  shotCard: v.optional(shotCardValidator),
  contentType: v.optional(v.string()),
  size: v.optional(v.number()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
  thumbSize: v.optional(v.number()),
  thumbWidth: v.optional(v.number()),
  thumbHeight: v.optional(v.number()),
  promptId: v.optional(v.id("prompts")),
  designInspirationId: v.optional(v.id("designInspirations")),
  bookmarkId: v.optional(v.id("bookmarks")),
  tagIds: v.array(v.id("tags")),
  folderId: v.optional(v.id("folders")),
  ingestKey: v.optional(v.string()),
  contentHash: v.optional(v.string()),
  modelName: v.optional(v.string()),
  isPublic: v.optional(v.boolean()),
  isFeatured: v.optional(v.boolean()),
  isLiked: v.optional(v.boolean()),
  likedAt: v.optional(v.number()),
  starredAt: v.optional(v.number()),
  starNote: v.optional(v.string()),
  worldPageHidden: v.optional(v.boolean()),
  worldPageHiddenReason: v.optional(v.string()),
  heroRendition: v.optional(
    v.object({
      variants: v.array(v.object({ r2Key: v.string(), width: v.number(), height: v.number() })),
      model: v.string(),
      createdAt: v.number(),
    }),
  ),
  superLikedAt: v.optional(v.number()),
  curatedByUserId: v.optional(v.string()),
  curatedAt: v.optional(v.number()),
  pillar: optionalPillarValidator,
  generationType: generationTypeValidator,
  assetRole: storedAssetRoleValidator,
  ingestSource: ingestSourceValidator,
  assetPackId: v.optional(v.id("assetPacks")),
  packSlotIndex: v.optional(v.number()),
  cinemaMetadata: cinemaMetadataValidator,
  midjourneyMetadata: midjourneyMetadataValidator,
  thumbVariants: v.optional(v.array(thumbVariantValidator)),
  createdAt: v.number(),
});

