import { createServer } from "node:http";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { DropboxApiService } from "./dropbox.js";

const config = loadConfig();
const database = await openDatabase(config.DATABASE_PATH);
const app = createApp({
  config,
  database,
  dropbox: new DropboxApiService(config)
});

const server = createServer(app);
let shuttingDown = false;

server.listen(config.PORT, config.HOST, () => {
  void printStartupBanner();
});

async function printStartupBanner(): Promise<void> {
  const port = config.PORT;
  const configured = config.PUBLIC_SERVER_URL.replace(/\/$/, "");
  const configuredIsLocal = isLocalHostUrl(configured);
  const publicIp = await fetchPublicIpv4();
  const publicUrl = publicIp ? `http://${publicIp}:${port}` : null;
  const friendsUrl = !configuredIsLocal ? configured : publicUrl || `http://localhost:${port}`;

  console.log(`Game Manager server listening on ${config.HOST}:${port}`);
  console.log(`Local URL: http://localhost:${port}`);
  console.log(`Friends should use: ${friendsUrl}`);
}

function isLocalHostUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return true;
  }
}

async function fetchPublicIpv4(): Promise<string | null> {
  const endpoints = ["https://api.ipify.org", "https://ipv4.icanhazip.com"];
  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const response = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(timer);
      if (!response.ok) continue;
      const text = (await response.text()).trim();
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) {
        return text;
      }
    } catch {
      // Try the next endpoint.
    }
  }
  return null;
}

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}. Saving database and shutting down...`);
  server.close(() => {
    try {
      database.close();
      console.log("Database saved.");
      process.exit(0);
    } catch (error) {
      console.error("Failed to save database during shutdown.", error);
      process.exit(1);
    }
  });

  // Force exit if open connections hang.
  setTimeout(() => {
    try {
      database.close();
    } catch {
      // ignore
    }
    process.exit(1);
  }, 5_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
