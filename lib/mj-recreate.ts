import { aspectOf } from "./mj-describe";
import { composeExpanded, splitCommand, type ExpandMade } from "./mj-expand";
import type { RecreateAttach } from "./mj-image-edit-contract";

// Recreate a take in Midjourney (extension image edit → "To Midjourney").
//
// Michael, 4 Dec 2026: the image model (Seedream) is the "thinking" model that
// builds a controlled picture; Midjourney is the artistic one. So a take that
// reads right is described in words and sent back through Midjourney in the
// look of the frame the edit started from: the description carries the content,
// the original frame's own codes (--profile, --sref, --stylize …) carry the look,
// and the take can ride along as an image prompt or a style reference.

/** What the describer is told, on top of its own rules. */
export const RECREATE_NOTE = [
  "This picture is a controlled composition to be recreated in Midjourney as closely as words allow.",
  "Describe exactly what the camera sees: every subject and where it stands in the frame (left, right, centre, near, far), pose and action, the camera distance and angle, the place, the light and its direction.",
  "Keep the staging literal and complete; invent nothing that is not in the picture.",
  "The look (medium, rendering, palette, grain) comes from style codes added after your words, so name the medium in a few words at most and spend the prompt on content and composition.",
].join(" ");

// Profiles Michael retired (CINEMATIC, 19 Nov 2026; AndromedaCartoon, 11 Nov 2026): never sent again,
// alone or stacked, even when the original frame was made with one.
export const RETIRED_PROFILES = ["nhwnqau", "n9iqix8"];

export const recreateNote =(extra?: string) => [RECREATE_NOTE, extra?.trim() ? `His note: ${extra.trim().slice(0, 400)}` : ""].filter(Boolean).join(" ");

export type Recreated = ExpandMade & {
  /** Everything after the words, as one line: flags, --sref, --profile. */
  tail: string;
  /** The take's own aspect, when its size is known. */
  aspect?: string;
  attach: RecreateAttach;
  /** True when the original frame's command carried codes to put back. */
  styled: boolean;
};

/**
 * The description of a take as a full Midjourney command in the original
 * frame's look. The take's own aspect replaces the original's --ar (an edit may
 * have reframed it); image prompts of the original are not carried.
 */
export function recreateCommand(input: {
  words: string; command?: string; takeUrl?: string; attach?: RecreateAttach; width?: number; height?: number; title?: string;
}): Recreated {
  const split = splitCommand(input.command);
  const source = { ...split, profiles: split.profiles.filter((code) => !RETIRED_PROFILES.includes(code.toLowerCase())) };
  const attach: RecreateAttach = input.attach && /^https:\/\/\S+$/.test(input.takeUrl ?? "") ? input.attach : "none";
  const aspect = aspectOf(undefined, input.width, input.height);
  const made = composeExpanded(input.title || "Recreated take", input.words.replace(/\s+/g, " ").trim(), source, {
    attach, attachUrl: input.takeUrl, ...(aspect ? { aspect } : {}), fallbackAspect: aspect,
  });
  // A frame with no version flag of its own still goes out as V8.2.
  const rest = /(^|\s)--(v|version|niji)\s/i.test(`${made.rest} `) ? made.rest : `${made.rest} --v 8.2`.trim();
  const tail = [
    rest,
    made.srefs.length ? `--sref ${made.srefs.map((ref) => `${ref.url || ref.code}${typeof ref.weight === "number" ? `::${ref.weight}` : ""}`).join(" ")}` : "",
    made.profiles.length ? `--profile ${made.profiles.join(" ")}` : "",
  ].filter(Boolean).join(" ");
  const prompt = [...made.images, made.words, tail].filter(Boolean).join(" ");
  return { ...made, rest, prompt, tail, aspect, attach, styled: source.profiles.length > 0 || source.srefs.length > 0 };
}
