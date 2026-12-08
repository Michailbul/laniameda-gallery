import { describe, expect, test } from "bun:test";
import { stageOfModel } from "@/lib/review-stage";

describe("review stage from the model", () => {
  test("Seedream is a concept, Midjourney and Niji are finals", () => {
    expect(stageOfModel("Seedream 5.5")).toBe("concept");
    expect(stageOfModel("seedream-5.5")).toBe("concept");
    expect(stageOfModel("Seedream 5.5 (fal)")).toBe("concept");
    expect(stageOfModel("Midjourney 8.2")).toBe("final");
    expect(stageOfModel("Midjourney V8.2")).toBe("final");
    expect(stageOfModel("Midjourney Niji 8")).toBe("final");
    expect(stageOfModel("midjourney")).toBe("final");
  });
  test("an unknown or missing model has no stage", () => {
    expect(stageOfModel(undefined)).toBeUndefined();
    expect(stageOfModel("")).toBeUndefined();
    expect(stageOfModel("import")).toBeUndefined();
    expect(stageOfModel("GPT Image 2.5")).toBeUndefined();
  });
});
