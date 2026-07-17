/**
 * Prepare GameManagerUpdater artifacts for desktop packaging.
 * Ships GameManagerUpdater.cjs (launched by Electron with ELECTRON_RUN_AS_NODE=1).
 * Optional .exe is used when present but is not required.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const updaterRoot = path.resolve(root, "..");
const outDir = path.join(updaterRoot, "dist");
const cjsPath = path.join(outDir, "GameManagerUpdater.cjs");

if (!fs.existsSync(cjsPath)) {
  console.error("Missing GameManagerUpdater.cjs — run npm run build first.");
  process.exit(1);
}

// Remove stale helper copies that are no longer shipped.
for (const stale of ["GameManagerUpdater.cmd"]) {
  const stalePath = path.join(outDir, stale);
  if (fs.existsSync(stalePath)) fs.unlinkSync(stalePath);
}

if (fs.existsSync(path.join(outDir, "GameManagerUpdater.exe"))) {
  console.log(`Found GameManagerUpdater.exe`);
} else {
  console.log(`Using GameManagerUpdater.cjs (Electron ELECTRON_RUN_AS_NODE handoff).`);
}
console.log(`Ready: ${cjsPath}`);
process.exit(0);
