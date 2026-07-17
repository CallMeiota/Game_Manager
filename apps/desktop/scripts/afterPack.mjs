import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconPath = path.join(root, "build", "icon.ico");
const rceditPath = path.resolve(root, "../../node_modules/rcedit/bin/rcedit-x64.exe");

function runRcedit(exePath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(rceditPath, [exePath, ...args], { stdio: "inherit", windowsHide: true });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`rcedit exited with code ${code}`));
    });
  });
}

/**
 * Embed the app icon into the Windows .exe without winCodeSign/symlink privileges.
 * Desktop + taskbar icons come from the executable resource, not BrowserWindow alone.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== "win32") return;

  if (!fs.existsSync(rceditPath)) {
    throw new Error(`rcedit binary missing at ${rceditPath}`);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`Icon missing at ${iconPath}`);
  }

  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);

  await runRcedit(exePath, ["--set-icon", iconPath]);
  await runRcedit(exePath, ["--set-version-string", "ProductName", "Game Manager"]);
  await runRcedit(exePath, ["--set-version-string", "FileDescription", "Game Manager"]);
  await runRcedit(exePath, ["--set-version-string", "CompanyName", "Game Manager"]);

  console.log(`Embedded icon into ${exePath}`);
}
