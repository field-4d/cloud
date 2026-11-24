import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function parseEnvText(source) {
  const entries = {};
  const lines = String(source ?? "").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const rawValue = trimmed.slice(separatorIndex + 1).trim();
    const unquoted =
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
        ? rawValue.slice(1, -1)
        : rawValue;

    entries[key] = unquoted;
  }

  return entries;
}

export function loadLocalEnv(rootDir = process.cwd()) {
  const files = [".env", ".env.local"];

  for (const fileName of files) {
    const fullPath = path.join(rootDir, fileName);
    if (!existsSync(fullPath)) {
      continue;
    }

    const parsed = parseEnvText(readFileSync(fullPath, "utf8"));
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] == null || process.env[key] === "") {
        process.env[key] = value;
      }
    }
  }
}
