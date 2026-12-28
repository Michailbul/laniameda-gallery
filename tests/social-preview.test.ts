import { expect, test } from "bun:test";
import { foldText, groupPosts, inTab, parseHashtags, postedText, postShape } from "../lib/social-preview";

test("hashtags go under the caption on Instagram and nowhere else", () => {
  expect(postedText("instagram", "A red M3.\n", ["CGI", "#Blender3D"])).toBe("A red M3.\n\n#CGI #Blender3D");
  expect(postedText("x", "A red M3.", ["CGI"])).toBe("A red M3.");
  expect(parseHashtags("#CGI, Blender3D  ##CGI\nBMW")).toEqual(["CGI", "Blender3D", "BMW"]);
});

test("a wide YouTube video is not drawn as a Short", () => {
  expect(postShape({ platform: "youtube_shorts", format: "video" })).toBe("feed");
  expect(postShape({ platform: "youtube_shorts", format: "short" })).toBe("tall");
  expect(postShape({ platform: "instagram", format: "carousel" })).toBe("feed");
});

test("text folds where the platform cuts it", () => {
  expect(foldText("x", "Short enough.")).toBeNull();
  expect(foldText("instagram", "One\nTwo\nThree")).toBe("One\nTwo");
  expect(foldText("x", "word ".repeat(80))!.length).toBeLessThanOrEqual(280);
});

test("posts group by platform in the page's order, tall apart from feed; archived stays in its own tab", () => {
  const post = (platform: "x" | "instagram", format: "reel" | "carousel" | "video") => ({ platform, format, status: "review" as const });
  const groups = groupPosts([post("x", "video"), post("instagram", "carousel"), post("instagram", "reel")], "platform", ["instagram", "x"]);
  expect(groups.map((g) => [g.key, g.tall.length, g.feed.length])).toEqual([["instagram", 1, 1], ["x", 0, 1]]);
  expect([inTab("all", "archived"), inTab("all", "draft"), inTab("review", "approved"), inTab("ready", "scheduled")]).toEqual([false, true, false, true]);
});
