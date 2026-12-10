// The Midjourney job page a frame came from
// (https://www.midjourney.com/jobs/<uuid>?index=<n>), worked out from what an
// asset carries. Most Midjourney saves keep the job page as `sourceUrl`; some
// imports (the 7 Dec 2026 Organize zip) kept only the file name, which still
// holds the job id and tile index:
//   mj-<uuid>-<i>.png                       (gallery saves)
//   <prompt words>_<uuid>_<i>.png           (Midjourney's own download names)
//   cassandra:mj-like:<uuid>:<i>            (ingest keys)

const UUID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
const JOB_PAGE = new RegExp(`^https?://(?:www\\.)?midjourney\\.com/jobs/${UUID}(?:[/?#]|$)`, "i");
const CDN_TILE = new RegExp(`^https?://cdn\\.midjourney\\.com/(?:video/)?${UUID}/(?:\\d+_)?(\\d{1,2})[._]`, "i");
const NAMED_TILE = new RegExp(`${UUID}(?:[-_:](\\d{1,2}))?(?![0-9a-f-])`, "i");
const MIDJOURNEY_MODEL = /midjourney|niji|^mj\b/i;

export type MidjourneyJobSource = {
  sourceUrl?: string | null;
  fileName?: string | null;
  ingestKey?: string | null;
  modelName?: string | null;
  midjourneyMetadata?: { jobId: string; tileIndex?: number } | null;
};

export const midjourneyJobLink = (jobId: string, index?: number) =>
  `https://www.midjourney.com/jobs/${jobId.toLowerCase()}${index !== undefined ? `?index=${index}` : ""}`;

const indexOf = (value?: string) => {
  if (value === undefined) return undefined;
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < 16 ? index : undefined;
};

/** The job page, or undefined when nothing on the asset names one. */
export function midjourneyJobUrl(asset: MidjourneyJobSource): string | undefined {
  const source = asset.sourceUrl?.trim() ?? "";
  const page = source.match(JOB_PAGE);
  if (page) {
    const index = indexOf(source.match(/[?&]index=(\d{1,2})/)?.[1]);
    return midjourneyJobLink(page[1]!, index);
  }
  const tile = source.match(CDN_TILE);
  if (tile) return midjourneyJobLink(tile[1]!, indexOf(tile[2]));

  const meta = asset.midjourneyMetadata;
  if (meta?.jobId && new RegExp(`^${UUID}$`, "i").test(meta.jobId)) {
    return midjourneyJobLink(meta.jobId, indexOf(meta.tileIndex?.toString()));
  }

  // File names and ingest keys carry ids from other tools too (Higgsfield's
  // hf_<date>_<uuid>.png), so only trust them on a Midjourney frame: the model
  // says Midjourney, or, with no model, the file is one of ours (mj-<job>-<i>).
  const model = asset.modelName?.trim();
  const fileName = asset.fileName?.trim() ?? "";
  const isMidjourney = model ? MIDJOURNEY_MODEL.test(model) : /^mj-/i.test(fileName);
  if (!isMidjourney) return undefined;
  for (const name of [fileName, asset.ingestKey?.trim() ?? ""]) {
    const named = name.match(NAMED_TILE);
    if (named) return midjourneyJobLink(named[1]!, indexOf(named[2]));
  }
  return undefined;
}
