import { describe, expect, test } from "bun:test";
import { midjourneyJobUrl } from "../lib/midjourney-job";

const JOB = "65042119-59a3-45b4-8149-22229fb0f89b";
const PAGE = `https://www.midjourney.com/jobs/${JOB}`;

describe("midjourneyJobUrl", () => {
  test("keeps a stored job page, tile included", () => {
    expect(midjourneyJobUrl({ sourceUrl: `${PAGE}?index=2` })).toBe(`${PAGE}?index=2`);
    expect(midjourneyJobUrl({ sourceUrl: `https://midjourney.com/jobs/${JOB.toUpperCase()}` })).toBe(PAGE);
  });

  test("turns a CDN tile into its job page", () => {
    expect(midjourneyJobUrl({ sourceUrl: `https://cdn.midjourney.com/${JOB}/0_3.png` })).toBe(`${PAGE}?index=3`);
  });

  test("reads the job from Midjourney metadata", () => {
    expect(midjourneyJobUrl({ midjourneyMetadata: { jobId: JOB, tileIndex: 1 } })).toBe(`${PAGE}?index=1`);
  });

  test("recovers the job from a zip import's file name or ingest key", () => {
    const modelName = "Midjourney V8.2";
    expect(midjourneyJobUrl({ modelName, fileName: `3D_cinematic_scene._On_the_deck_${JOB}_0.png` })).toBe(`${PAGE}?index=0`);
    expect(midjourneyJobUrl({ modelName, fileName: "up.jpg", ingestKey: `cassandra:mj-like:${JOB}:2` })).toBe(`${PAGE}?index=2`);
    expect(midjourneyJobUrl({ fileName: `mj-${JOB}-1.png` })).toBe(`${PAGE}?index=1`);
  });

  test("never links a frame from another model", () => {
    expect(midjourneyJobUrl({ modelName: "Seedream 5.5", fileName: `hf_20261120_144015_${JOB} (4).png` })).toBeUndefined();
    expect(midjourneyJobUrl({ sourceUrl: "https://aigc.topviewai.app/x/0.png", modelName: "Seedream 5.5" })).toBeUndefined();
    expect(midjourneyJobUrl({ modelName: "Midjourney V8.2", fileName: "beach-town-street.jpg" })).toBeUndefined();
  });
});
