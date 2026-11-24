import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const scanEntries = ["src", "server", "README.md", "package.json", "vite.config.ts", ".env.example"];
const failures = [];

function walk(entryPath) {
  const fullPath = path.join(rootDir, entryPath);
  const stats = statSync(fullPath);

  if (stats.isDirectory()) {
    return readdirSync(fullPath, { withFileTypes: true }).flatMap((entry) =>
      walk(path.join(entryPath, entry.name))
    );
  }

  return [fullPath];
}

function relative(filePath) {
  return path.relative(rootDir, filePath);
}

const files = scanEntries.flatMap((entry) => walk(entry));

for (const filePath of files) {
  const text = readFileSync(filePath, "utf8");

  if (/\b(?:TODO|FIXME)\b/.test(text)) {
    failures.push(`${relative(filePath)} contains TODO or FIXME markers.`);
  }

  if (/PUT_[A-Z0-9_]+_HERE/.test(text)) {
    failures.push(`${relative(filePath)} contains unreplaced placeholder text.`);
  }

  if (/console\.log\(/.test(text)) {
    failures.push(`${relative(filePath)} contains console.log usage.`);
  }

  if (/https:\/\/apisync-[^"'`\s)]+/.test(text)) {
    failures.push(`${relative(filePath)} contains a hardcoded API base URL.`);
  }

  if (/DEFAULT_OWNER\s*=\s*["'`][^"'`]+["'`]/.test(text)) {
    failures.push(`${relative(filePath)} contains a hardcoded owner value.`);
  }

  if (/DEFAULT_MAC_ADDRESS\s*=\s*["'`][^"'`]+["'`]/.test(text)) {
    failures.push(`${relative(filePath)} contains a hardcoded MAC address.`);
  }

  if (/window\.alert\([^)]*\)/.test(text)) {
    failures.push(`${relative(filePath)} contains window.alert usage.`);
  }
}

if (failures.length > 0) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.exit(1);
}

process.stdout.write("lint ok\n");
