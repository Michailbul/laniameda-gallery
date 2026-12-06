import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

// The gallery's scheduled jobs: the morning newspaper, compiled at
// 05:30 UTC (07:30 Prague in winter, 06:30 in summer) for the configured
// owner, then announced on Telegram when a bot token is set. See
// convex/newspaper.ts and agent-docs/features/newspaper/PRD.md.
const crons = cronJobs();

crons.daily("compile the morning newspaper", { hourUTC: 5, minuteUTC: 30 }, internal.newspaper.compileAll, {});

// The swipe sorter's daily run: every hour new saves go into the inbox; at
// 9:00 in Prague (summer or winter) the bot says what today's run holds.
// See convex/swipeRun.ts.
crons.hourly("swipe inbox and the morning run", { minuteUTC: 0 }, internal.swipeRun.hourly, {});

export default crons;
