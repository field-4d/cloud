import { spawn } from "node:child_process";

const rootDir = process.cwd();
const npmExecutable = process.platform === "win32" ? "npm.cmd" : "npm";
const npmNeedsShell = process.platform === "win32";

const children = [
  spawn(process.execPath, ["server/alert-ai-server.mjs"], {
    cwd: rootDir,
    env: process.env,
    stdio: "inherit",
  }),
  spawn(npmExecutable, ["run", "dev:app"], {
    cwd: rootDir,
    env: process.env,
    stdio: "inherit",
    shell: npmNeedsShell,
  }),
];

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

children.forEach((child) => {
  child.on("exit", (code) => {
    if (code && code !== 0) {
      shutdown("SIGTERM");
      process.exit(code);
    }
  });
});
