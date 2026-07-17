#!/usr/bin/env node
/**
 * After `npm run package:windows`, write release/latest.json for Dropbox upload.
 *
 * Usage:
 *   node apps/desktop/scripts/write-update-manifest.mjs
 *   node apps/desktop/scripts/write-update-manifest.mjs --notes "Bug fixes"
 *   node apps/desktop/scripts/write-update-manifest.mjs --installer-path "/Software Releases/Game-Manager-Setup-0.6.1.exe"
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, "..");
const packageJson = JSON.parse(fs.readFileSync(path.join(desktopRoot, "package.json"), "utf8"));
const version = String(packageJson.version);
const releaseDir = path.join(desktopRoot, "release");
const installerName = `Game-Manager-Setup-${version}.exe`;
const installerFile = path.join(releaseDir, installerName);

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  if (index < 0) return null;
  return process.argv[index + 1] || null;
}

if (!fs.existsSync(installerFile)) {
  console.error(`Installer not found: ${installerFile}`);
  console.error("Run npm run package:windows first.");
  process.exit(1);
}

const notes = readArg("--notes") || `Game Manager ${version}`;
const installerPath = readArg("--installer-path") || `/Software Releases/${installerName}`;

const hash = crypto.createHash("sha256");
hash.update(fs.readFileSync(installerFile));
const sha256 = hash.digest("hex");
const installerSize = fs.statSync(installerFile).size;
const publishedAt = new Date().toISOString();

const manifest = {
  version,
  installerPath,
  installerName,
  installerSize,
  sha256,
  publishedAt,
  notes
};

const outPath = path.join(releaseDir, "latest.json");
fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

console.log(`Wrote ${outPath}`);
console.log(`version: ${version}`);
console.log(`installerPath: ${installerPath}`);
console.log(`sha256: ${sha256}`);
console.log("");
console.log("Upload both files to Dropbox:");
console.log(`  1) ${installerFile}`);
console.log(`     → ${installerPath}`);
console.log(`  2) ${outPath}`);
console.log("     → /Releases/latest.json  (or your DROPBOX_UPDATE_MANIFEST_PATH)");
console.log("Then Validate + Publish from Admin → Releases (do not overwrite a previously published EXE).");
