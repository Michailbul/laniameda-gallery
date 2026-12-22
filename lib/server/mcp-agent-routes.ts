import { POST as bookmarksPost } from "@/app/api/agent/bookmarks/route";
import { POST as customizePost } from "@/app/api/agent/customize/route";
import { POST as galleryPost } from "@/app/api/agent/gallery/route";
import { POST as ingestPost } from "@/app/api/agent/ingest/route";
import { POST as ingestBatchPost } from "@/app/api/agent/ingest/batch/route";
import { POST as ingestDeletePost } from "@/app/api/agent/ingest/delete/route";
import { POST as ingestUpdatePost } from "@/app/api/agent/ingest/update/route";
import { POST as uploadsPost } from "@/app/api/agent/uploads/route";
import { POST as videoRefsPost } from "@/app/api/agent/video-refs/route";
import { POST as storiesPost } from "@/app/api/agent/stories/route";
import { POST as presetsPost } from "@/app/api/agent/presets/route";
import { POST as instructionsPost } from "@/app/api/agent/instructions/route";
import { POST as posterPost } from "@/app/api/agent/poster/route";
import { POST as skillsPost } from "@/app/api/agent/skills/route";
import { POST as srefsPost } from "@/app/api/agent/srefs/route";
import { POST as charactersPost } from "@/app/api/agent/characters/route";
import { POST as moodboardsPost } from "@/app/api/agent/moodboards/route";
import { POST as mjQueuePost } from "@/app/api/agent/mj-queue/route";
import { POST as commentsPost } from "@/app/api/agent/comments/route";
import { POST as editsPost } from "@/app/api/agent/edits/route";
import { POST as inboxPost } from "@/app/api/agent/inbox/route";
import { POST as worldsPost } from "@/app/api/agent/worlds/route";
import { POST as stylesPost } from "@/app/api/agent/styles/route";
import { POST as imageEditsPost } from "@/app/api/agent/image-edits/route";
import { POST as tasksPost } from "@/app/api/agent/tasks/route";
import { POST as newspaperPost } from "@/app/api/agent/newspaper/route";
import { POST as inspirationPost } from "@/app/api/agent/inspiration/route";
import { POST as reviewPost } from "@/app/api/agent/review/route";
import { POST as projectsPost } from "@/app/api/agent/projects/route";
import { POST as lockedPromptsPost } from "@/app/api/agent/locked-prompts/route";
import { POST as promptGridPost } from "@/app/api/agent/prompt-grid/route";
import { POST as publicationsPost } from "@/app/api/agent/publications/route";

// The /api/agent/* handlers the hosted MCP calls in-process, keyed by path.
export const AGENT_ROUTES: Record<string, (request: Request) => Promise<Response>> = {
  "/api/agent/image-edits": imageEditsPost,
  "/api/agent/srefs": srefsPost,
  "/api/agent/characters": charactersPost,
  "/api/agent/moodboards": moodboardsPost,
  "/api/agent/mj-queue": mjQueuePost,
  "/api/agent/comments": commentsPost,
  "/api/agent/edits": editsPost,
  "/api/agent/inbox": inboxPost,
  "/api/agent/worlds": worldsPost,
  "/api/agent/styles": stylesPost,
  "/api/agent/tasks": tasksPost,
  "/api/agent/newspaper": newspaperPost,
  "/api/agent/inspiration": inspirationPost,
  "/api/agent/review": reviewPost,
  "/api/agent/projects": projectsPost,
  "/api/agent/locked-prompts": lockedPromptsPost,
  "/api/agent/prompt-grid": promptGridPost,
  "/api/agent/publications": publicationsPost,
  "/api/agent/skills": skillsPost,
  "/api/agent/instructions": instructionsPost,
  "/api/agent/poster": posterPost,
  "/api/agent/stories": storiesPost,
  "/api/agent/presets": presetsPost,
  "/api/agent/bookmarks": bookmarksPost,
  "/api/agent/customize": customizePost,
  "/api/agent/gallery": galleryPost,
  "/api/agent/ingest": ingestPost,
  "/api/agent/ingest/batch": ingestBatchPost,
  "/api/agent/ingest/delete": ingestDeletePost,
  "/api/agent/ingest/update": ingestUpdatePost,
  "/api/agent/uploads": uploadsPost,
  "/api/agent/video-refs": videoRefsPost,
};
