import esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const updaterRoot = path.resolve(root, "..");

await esbuild.build({
  entryPoints: [path.join(updaterRoot, "src/main.ts")],
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  outfile: path.join(updaterRoot, "dist/GameManagerUpdater.cjs"),
  packages: "bundle"
});

console.log("Bundled dist/GameManagerUpdater.cjs");
