import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const updaterDist = path.resolve(desktopRoot, "..", "updater", "dist");
const outDir = path.join(desktopRoot, "build", "updater");

fs.mkdirSync(outDir, { recursive: true });

// Clear previous helper copies so stale .cmd files are not repackaged.
for (const name of fs.readdirSync(outDir)) {
  fs.unlinkSync(path.join(outDir, name));
}

for (const name of ["GameManagerUpdater.cjs", "GameManagerUpdater.exe"]) {
  const src = path.join(updaterDist, name);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, name));
    console.log(`Copied ${name} → build/updater/`);
  }
}

if (!fs.existsSync(path.join(outDir, "GameManagerUpdater.cjs")) && !fs.existsSync(path.join(outDir, "GameManagerUpdater.exe"))) {
  console.error("No updater helper artifacts found under apps/updater/dist.");
  process.exit(1);
}
