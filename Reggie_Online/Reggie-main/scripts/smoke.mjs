import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const distDir = path.join(rootDir, "dist");
const indexPath = path.join(distDir, "index.html");

if (!existsSync(indexPath)) {
  process.stderr.write("dist/index.html is missing. Run the build before the smoke check.\n");
  process.exit(1);
}

const html = readFileSync(indexPath, "utf8");

if (!html.includes('id="root"')) {
  process.stderr.write("dist/index.html does not contain the root mount node.\n");
  process.exit(1);
}

const assetMatches = [...html.matchAll(/assets\/[^"' )]+/g)].map((match) => match[0]);

if (assetMatches.length === 0) {
  process.stderr.write("dist/index.html does not reference bundled assets.\n");
  process.exit(1);
}

for (const asset of assetMatches) {
  const assetPath = path.join(distDir, asset);
  if (!existsSync(assetPath)) {
    process.stderr.write(`Missing build asset: ${asset}\n`);
    process.exit(1);
  }

  if (statSync(assetPath).size === 0) {
    process.stderr.write(`Empty build asset: ${asset}\n`);
    process.exit(1);
  }
}

process.stdout.write("smoke ok\n");
