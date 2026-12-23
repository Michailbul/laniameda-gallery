import { spawn } from "node:child_process";

import { buildSanitizedConvexEnv } from "./lib/convex-dev-env";

// Fail before a cloud push if a whole-document return has drifted from storage.
if (!process.argv.includes("--local")) {
  const check = Bun.spawnSync(["bun", "test", "tests/document-return-validators.test.ts"], {
    stdout: "inherit",
    stderr: "inherit",
    env: buildSanitizedConvexEnv(process.env),
  });
  if (check.exitCode !== 0) process.exit(check.exitCode ?? 1);
}

const child = spawn("bunx", ["convex", "dev", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: buildSanitizedConvexEnv(process.env),
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
