import crypto from "node:crypto";
import https from "node:https";
import { Readable } from "node:stream";
import axios from "axios";
import type { AppConfig } from "./config.js";

export type DropboxDownloadLink = {
  url: string;
  expiresAt: string | null;
};

export type DropboxFileMetadata = {
  name: string;
  pathDisplay: string;
  /** Prefer this for content API calls (Dropbox canonical path). */
  pathLower: string;
  size: number;
  rev?: string | null;
  contentHash?: string | null;
  serverModified?: string | null;
};

export type DropboxHashResult = {
  sha256: string;
  size: number;
  rev?: string | null;
  contentHash?: string | null;
  serverModified?: string | null;
};

/** Raised when a streamed download exceeds the caller's byte budget. */
export class DropboxFileTooLargeError extends Error {
  constructor(message = "The installer exceeds the configured maximum size.") {
    super(message);
    this.name = "DropboxFileTooLargeError";
  }
}

export interface DropboxService {
  getTemporaryDownloadLink(path: string): Promise<DropboxDownloadLink>;
  getFileMetadata(path: string): Promise<DropboxFileMetadata>;
  /** Download a small text/JSON file from Dropbox (content API). */
  downloadFileText(path: string): Promise<string>;
  /** Resolve an HTTPS Dropbox shared link to a canonical file path in the owner's Dropbox. */
  resolveSharedLinkPath(url: string): Promise<string>;
  /** Stream a file and compute its SHA-256 without buffering it all in memory. Aborts past `maxBytes`. */
  hashFile(path: string, maxBytes: number, expectedSize?: number): Promise<DropboxHashResult>;
  /** Upload small UTF-8 text (e.g. the update manifest), overwriting any existing file. */
  uploadFileText(path: string, content: string): Promise<void>;
}

export class DropboxApiService implements DropboxService {
  private accessToken: string | null = null;
  private accessTokenExpiresAt = 0;

  constructor(private readonly config: AppConfig) {}

  async getTemporaryDownloadLink(path: string): Promise<DropboxDownloadLink> {
    try {
      const accessToken = await this.getAccessToken();
      const response = await axios.post(
        "https://api.dropboxapi.com/2/files/get_temporary_link",
        { path },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          }
        }
      );

      return {
        url: response.data.link,
        expiresAt: response.data.expires_at ?? null
      };
    } catch (error) {
      throw await normalizeDropboxError(error);
    }
  }

  async getFileMetadata(path: string): Promise<DropboxFileMetadata> {
    try {
      const accessToken = await this.getAccessToken();
      const response = await axios.post(
        "https://api.dropboxapi.com/2/files/get_metadata",
        { path, include_media_info: false, include_deleted: false },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          }
        }
      );

      if (response.data[".tag"] !== "file") {
        throw new Error("Dropbox path exists, but it is not a file.");
      }

      return {
        name: String(response.data.name),
        pathDisplay: String(response.data.path_display ?? path),
        pathLower: String(response.data.path_lower ?? path).toLowerCase(),
        size: Number(response.data.size ?? 0),
        rev: typeof response.data.rev === "string" ? response.data.rev : null,
        contentHash: typeof response.data.content_hash === "string" ? response.data.content_hash : null,
        serverModified: typeof response.data.server_modified === "string" ? response.data.server_modified : null
      };
    } catch (error) {
      throw await normalizeDropboxError(error);
    }
  }

  async downloadFileText(path: string): Promise<string> {
    let accessToken: string;
    try {
      accessToken = await this.getAccessToken();
    } catch (error) {
      throw await normalizeDropboxError(error);
    }

    // Node https — Axios injects application/x-www-form-urlencoded on POST with no body,
    // which Dropbox files/download rejects.
    return await new Promise<string>((resolve, reject) => {
      const req = https.request(
        {
          hostname: "content.dropboxapi.com",
          path: "/2/files/download",
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Dropbox-API-Arg": httpHeaderSafeJson({ path })
          },
          timeout: 60_000
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const maxBytes = 256 * 1024;
          const chunks: Buffer[] = [];
          let total = 0;

          res.on("data", (chunk: Buffer) => {
            total += chunk.length;
            if (total > maxBytes) {
              res.destroy();
              reject(new Error("Dropbox text download exceeded the 256 KB limit."));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => {
            const body = Buffer.concat(chunks).toString("utf8");
            if (status >= 400) {
              const summary = summarizeDropboxErrorText(body) || `HTTP ${status}`;
              console.error("[dropbox] text download failed", { status, detail: summary.slice(0, 500) });
              reject(new Error(`Dropbox request failed (HTTP ${status}): ${summary}`));
              return;
            }
            resolve(body);
          });
          res.on("error", (error) => {
            reject(error instanceof Error ? error : new Error("Dropbox request failed."));
          });
        }
      );

      req.on("timeout", () => {
        req.destroy();
        reject(new Error("Dropbox timed out while reading that file."));
      });
      req.on("error", (error) => {
        reject(error instanceof Error ? error : new Error("Dropbox request failed."));
      });
      req.end();
    });
  }

  async resolveSharedLinkPath(url: string): Promise<string> {
    try {
      const accessToken = await this.getAccessToken();
      const response = await axios.post(
        "https://api.dropboxapi.com/2/sharing/get_shared_link_metadata",
        { url },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json"
          }
        }
      );

      if (response.data[".tag"] !== "file") {
        throw new Error("The Dropbox link does not point to a file.");
      }
      const pathLower =
        typeof response.data.path_lower === "string" ? response.data.path_lower : "";
      if (!pathLower) {
        throw new Error(
          "This Dropbox link could not be resolved to a file in your Dropbox. Use a link to a file you own."
        );
      }
      return pathLower;
    } catch (error) {
      throw await normalizeDropboxError(error);
    }
  }

  async hashFile(path: string, maxBytes: number, expectedSize?: number): Promise<DropboxHashResult> {
    if (Number.isFinite(expectedSize) && expectedSize && expectedSize > maxBytes) {
      throw new DropboxFileTooLargeError();
    }

    // Hash the same temporary-link bytes the desktop client downloads.
    // Dropbox content.files/download and dl.dropboxusercontent.com can disagree;
    // publishing a content-API SHA made every client fail checksum verification.
    let link: DropboxDownloadLink;
    let metadata: DropboxFileMetadata;
    try {
      metadata = await this.getFileMetadata(path);
      link = await this.getTemporaryDownloadLink(path);
    } catch (error) {
      throw await normalizeDropboxError(error);
    }

    if (Number.isFinite(expectedSize) && expectedSize && metadata.size !== expectedSize) {
      throw new Error(`Dropbox metadata size ${metadata.size} does not match expected ${expectedSize}.`);
    }
    if (metadata.size > maxBytes) {
      throw new DropboxFileTooLargeError();
    }

    return await hashHttpsUrl(link.url, maxBytes, expectedSize ?? metadata.size, {
      rev: metadata.rev ?? null,
      contentHash: metadata.contentHash ?? null,
      serverModified: metadata.serverModified ?? null
    });
  }

  async uploadFileText(path: string, content: string): Promise<void> {
    try {
      const accessToken = await this.getAccessToken();
      await axios.post("https://content.dropboxapi.com/2/files/upload", Buffer.from(content, "utf8"), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/octet-stream",
          "Dropbox-API-Arg": JSON.stringify({ path, mode: "overwrite", mute: true })
        },
        maxContentLength: Infinity,
        maxBodyLength: Infinity
      });
    } catch (error) {
      throw await normalizeDropboxError(error);
    }
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.accessTokenExpiresAt - 60_000) {
      return this.accessToken;
    }

    const { DROPBOX_ACCESS_TOKEN, DROPBOX_APP_KEY, DROPBOX_APP_SECRET, DROPBOX_REFRESH_TOKEN } = this.config;

    if (!DROPBOX_REFRESH_TOKEN) {
      if (!DROPBOX_ACCESS_TOKEN) {
        throw new Error("Dropbox credentials are not configured on the server.");
      }
      return DROPBOX_ACCESS_TOKEN;
    }

    if (!DROPBOX_APP_KEY || !DROPBOX_APP_SECRET) {
      throw new Error("Dropbox app key and secret are required when using a refresh token.");
    }

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: DROPBOX_REFRESH_TOKEN
    });

    const response = await axios.post("https://api.dropboxapi.com/oauth2/token", body, {
      auth: {
        username: DROPBOX_APP_KEY,
        password: DROPBOX_APP_SECRET
      }
    });

    const token = String(response.data.access_token);
    this.accessToken = token;
    this.accessTokenExpiresAt = Date.now() + Number(response.data.expires_in ?? 14_400) * 1000;
    return token;
  }
}

const DROPBOX_ERROR_BODY_MAX_BYTES = 64 * 1024;

async function normalizeDropboxError(error: unknown): Promise<Error> {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;

    if (error.code === "ECONNABORTED" || error.message.toLowerCase().includes("timeout")) {
      console.error("[dropbox] request timed out", { status: status ?? null });
      return new Error(
        "Dropbox timed out while downloading the installer for verification. Check your connection and try Validate again."
      );
    }

    const rawBody = await readDropboxErrorBody(error.response?.data);
    const summary = summarizeDropboxErrorText(rawBody) || sanitizeDropboxErrorText(error.message) || "unknown error";

    console.error("[dropbox] request failed", {
      status: status ?? null,
      detail: summary.slice(0, 500)
    });

    if (status === 401) {
      return new Error(
        "Dropbox rejected the access token (HTTP 401). Generate a new Dropbox access token, make sure the app has files.content.read and files.metadata.read scopes, paste it into DROPBOX_ACCESS_TOKEN, then restart the server."
      );
    }

    if (status === 409) {
      return new Error(
        `Dropbox could not find that file path (HTTP 409). Check the folder, filename, extension, spaces, and capitalization.${
          summary && summary !== "unknown error" ? ` ${summary}` : ""
        }`
      );
    }

    if (summary.toLowerCase().includes("content-type") || summary.toLowerCase().includes("unexpected content type")) {
      return new Error(
        `Dropbox rejected the download request (HTTP ${status ?? "unknown"}, Content-Type). Restart the server and try Validate again.`
      );
    }

    if (status) {
      return new Error(`Dropbox request failed (HTTP ${status}): ${summary}`);
    }
    return new Error(`Dropbox request failed: ${summary}`);
  }

  return error instanceof Error ? error : new Error("Dropbox request failed.");
}

/**
 * Consume failed Dropbox response bodies only. Successful installer downloads stay streamed into SHA-256.
 * Caps stream reads at 64 KB so Node Readable error objects are never JSON.stringified.
 */
async function readDropboxErrorBody(value: unknown, maxBytes = DROPBOX_ERROR_BODY_MAX_BYTES): Promise<string> {
  if (value == null) return "";

  if (typeof value === "string") {
    return value.slice(0, maxBytes);
  }

  if (Buffer.isBuffer(value)) {
    return value.subarray(0, maxBytes).toString("utf8");
  }

  if (value instanceof ArrayBuffer) {
    return Buffer.from(value).subarray(0, maxBytes).toString("utf8");
  }

  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, Math.min(value.byteLength, maxBytes)).toString("utf8");
  }

  if (isNodeReadableStream(value)) {
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of value) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          value.destroy();
          break;
        }
        chunks.push(buffer.subarray(0, remaining));
        total += Math.min(buffer.length, remaining);
        if (buffer.length > remaining || total >= maxBytes) {
          value.destroy();
          break;
        }
      }
    } catch {
      try {
        value.destroy();
      } catch {
        // ignore destroy failures while reading an error body
      }
    }
    const text = Buffer.concat(chunks).toString("utf8");
    return total >= maxBytes ? `${text}\n…(truncated)` : text;
  }

  if (typeof value === "object") {
    if ("error_summary" in value || ".tag" in value || "error" in value) {
      try {
        return JSON.stringify(value).slice(0, maxBytes);
      } catch {
        return "Unrecognized Dropbox error response";
      }
    }
    // Never JSON.stringify Node stream internals (_events, _readableState, …).
    return "Unrecognized Dropbox error response";
  }

  return String(value).slice(0, maxBytes);
}

function isNodeReadableStream(value: unknown): value is Readable {
  if (value instanceof Readable) return true;
  if (!value || typeof value !== "object") return false;
  const candidate = value as { readable?: unknown; pipe?: unknown; read?: unknown; _readableState?: unknown };
  return (
    candidate.readable === true &&
    typeof candidate.pipe === "function" &&
    typeof candidate.read === "function" &&
    candidate._readableState != null
  );
}

function summarizeDropboxErrorText(raw: string): string {
  const text = sanitizeDropboxErrorText(raw).trim();
  if (!text) return "";

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.error_summary === "string" && parsed.error_summary.trim()) {
      return sanitizeDropboxErrorText(parsed.error_summary.trim());
    }

    const tag = typeof parsed[".tag"] === "string" ? parsed[".tag"] : "";
    const nestedError = parsed.error;
    if (nestedError && typeof nestedError === "object") {
      const nested = nestedError as Record<string, unknown>;
      const nestedTag = typeof nested[".tag"] === "string" ? nested[".tag"] : "";
      const pathLookup = nested.path_lookup ?? nested.path;
      let pathDetail = "";
      if (pathLookup && typeof pathLookup === "object") {
        const lookup = pathLookup as Record<string, unknown>;
        const lookupTag = typeof lookup[".tag"] === "string" ? lookup[".tag"] : "";
        pathDetail = lookupTag ? ` path_lookup=${lookupTag}` : "";
      }
      const parts = [tag, nestedTag].filter(Boolean).join("/");
      if (parts || pathDetail) {
        return sanitizeDropboxErrorText(`${parts}${pathDetail}`.trim());
      }
    }

    if (tag) return sanitizeDropboxErrorText(tag);
  } catch {
    // not JSON — fall through to raw text
  }

  return text.slice(0, 500);
}

/** Strip anything that looks like tokens or temp URLs from error text shown to admins/logs. */
function sanitizeDropboxErrorText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/access[_-]?token["']?\s*[:=]\s*["']?[^"'&\s]+/gi, "access_token=[redacted]")
    .replace(/refresh[_-]?token["']?\s*[:=]\s*["']?[^"'&\s]+/gi, "refresh_token=[redacted]")
    .replace(/https?:\/\/dl\.dropboxusercontent\.com\/[^\s"']+/gi, "[temp-url-redacted]")
    .replace(/https?:\/\/[^\s"']*dropboxapi\.com\/[^\s"']+/gi, "[dropbox-url-redacted]");
}

/**
 * Stream-hash a Dropbox temporary download URL (same CDN path the desktop client uses).
 * Follows HTTPS redirects; rejects HTML interstitial pages.
 */
async function hashHttpsUrl(
  url: string,
  maxBytes: number,
  expectedSize: number | undefined,
  metadata: {
    rev: string | null;
    contentHash: string | null;
    serverModified: string | null;
  }
): Promise<DropboxHashResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Dropbox returned an invalid temporary download link.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Dropbox temporary download links must use HTTPS.");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 600_000);
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "GameManagerServer/1.0" }
    });
    if (!response.ok || !response.body) {
      throw new Error(`Dropbox temporary link download failed (HTTP ${response.status}).`);
    }
    const finalHost = new URL(response.url).hostname.toLowerCase();
    if (
      finalHost !== "dl.dropboxusercontent.com" &&
      !finalHost.endsWith(".dropboxusercontent.com") &&
      finalHost !== "www.dropbox.com" &&
      finalHost !== "dropbox.com"
    ) {
      throw new Error("Dropbox temporary link redirected to an unexpected host.");
    }
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      throw new Error("Dropbox returned an HTML page instead of the installer bytes.");
    }

    const hash = crypto.createHash("sha256");
    let size = 0;
    let firstChunk: Buffer | null = null;
    for await (const chunk of Readable.fromWeb(response.body as import("node:stream/web").ReadableStream)) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!firstChunk) {
        firstChunk = buffer.subarray(0, Math.min(buffer.length, 256));
        const preview = firstChunk.toString("utf8").trimStart().toLowerCase();
        if (preview.startsWith("<!doctype html") || preview.startsWith("<html")) {
          throw new Error("Dropbox returned an HTML page instead of the installer bytes.");
        }
      }
      size += buffer.length;
      if (size > maxBytes) {
        throw new DropboxFileTooLargeError();
      }
      hash.update(buffer);
    }

    if (Number.isFinite(expectedSize) && expectedSize && size !== expectedSize) {
      throw new Error(`Dropbox streamed ${size} bytes, expected ${expectedSize}.`);
    }

    return {
      sha256: hash.digest("hex").toLowerCase(),
      size,
      rev: metadata.rev,
      contentHash: metadata.contentHash,
      serverModified: metadata.serverModified
    };
  } catch (error) {
    if (error instanceof DropboxFileTooLargeError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        "Dropbox timed out while downloading the installer for verification. Check your connection and try Validate again."
      );
    }
    if (error instanceof Error) throw error;
    throw new Error("Dropbox request failed.");
  } finally {
    clearTimeout(timeout);
  }
}

/** Dropbox requires ASCII-safe JSON in Dropbox-API-Arg headers. */
function httpHeaderSafeJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}
