import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { adminPage } from "../src/adminPage.js";
import type { AppConfig } from "../src/config.js";
import { openDatabase } from "../src/db.js";
import type { DropboxService } from "../src/dropbox.js";

async function testServer(options?: {
  manifestPath?: string;
  dropbox?: DropboxService;
  maxInstallerSize?: number;
}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "game-manager-"));
  const config: AppConfig = {
    NODE_ENV: "test",
    PORT: 0,
    HOST: "127.0.0.1",
    PUBLIC_SERVER_URL: "http://localhost",
    DATABASE_PATH: path.join(dir, "test.db"),
    JWT_SECRET: "test-secret-with-enough-length",
    ADMIN_PASSWORD: "owner-password",
    DROPBOX_APP_KEY: undefined,
    DROPBOX_APP_SECRET: undefined,
    DROPBOX_ACCESS_TOKEN: undefined,
    DROPBOX_REFRESH_TOKEN: undefined,
    DROPBOX_UPDATE_MANIFEST_PATH: options?.manifestPath ?? "",
    MAX_UPDATE_INSTALLER_SIZE_BYTES: options?.maxInstallerSize ?? 500 * 1024 * 1024,
    CORS_ORIGIN: "*"
  };
  const database = await openDatabase(config.DATABASE_PATH);
  const dropbox: DropboxService = options?.dropbox ?? {
    getTemporaryDownloadLink: async () => ({
      url: "https://dropbox.example/game.zip",
      expiresAt: null
    }),
    getFileMetadata: async () => ({
      name: "game.zip",
      pathDisplay: "/Games/game.zip",
      pathLower: "/games/game.zip",
      size: 1024
    }),
    downloadFileText: async () => {
      throw new Error("Dropbox could not find that file path.");
    },
    resolveSharedLinkPath: async () => {
      throw new Error("Dropbox could not find that file path.");
    },
    hashFile: async () => ({ sha256: "0".repeat(64), size: 1024 }),
    uploadFileText: async () => {}
  };
  return request(createApp({ config, database, dropbox }));
}

describe("Game Manager API", () => {
  it("protects admin APIs and activates a device with an owner-generated code", async () => {
    const server = await testServer();

    await server.get("/api/admin/games").expect(401);

    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;
    expect(adminToken).toEqual(expect.any(String));

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 1, assignedName: "Kai" })
      .expect(201);
    const code = codeResponse.body[0].code;
    expect(codeResponse.body[0].assignedName).toBe("Kai");

    const activation = await server.post("/api/activate").send({ code, deviceLabel: "Test PC" }).expect(201);
    const deviceToken = activation.body.token;
    expect(activation.body.device.label).toBe("Test PC");
    expect(activation.body.assignedName).toBe("Kai");

    await server.post("/api/activate").send({ code, deviceLabel: "Second PC" }).expect(400);

    const game = await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Example Game",
        description: "A test game.",
        thumbnailUrl: "https://example.com/thumb.jpg",
        dropboxPath: "/Games/example.zip",
        version: "1.0.0",
        sizeLabel: "1 GB",
        executableRelativePath: "Game.exe",
        enabled: true
      })
      .expect(201);

    const catalog = await server.get("/api/games").set("Authorization", `Bearer ${deviceToken}`).expect(200);
    expect(catalog.body).toHaveLength(1);
    expect(catalog.body[0].dropboxPath).toBeUndefined();
    expect(catalog.body[0].isDeluxeEdition).toBe(false);
    expect(catalog.body[0].includesAllDLC).toBe(false);
    expect(catalog.body[0].isGotyEdition).toBe(false);
    expect(catalog.body[0].isYorhaEdition).toBe(false);
    expect(catalog.body[0].status).toBe("published");
    expect(catalog.body[0].enabled).toBe(true);

    const download = await server
      .post(`/api/games/${game.body.id}/download`)
      .set("Authorization", `Bearer ${deviceToken}`)
      .expect(200);
    expect(download.body.url).toBe("https://dropbox.example/game.zip");
  });

  it("persists deluxe, all-DLC, GOTY, and YoRHa edition badges on games", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const created = await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "007 First Light",
        description: "A deluxe pack.",
        thumbnailUrl: "https://example.com/007.jpg",
        dropboxPath: "/Games/007.zip",
        version: "1.0",
        sizeLabel: "40 GB",
        executableRelativePath: "Game.exe",
        enabled: true,
        isDeluxeEdition: true,
        includesAllDLC: true,
        isGotyEdition: true,
        isYorhaEdition: true
      })
      .expect(201);

    expect(created.body.isDeluxeEdition).toBe(true);
    expect(created.body.includesAllDLC).toBe(true);
    expect(created.body.isGotyEdition).toBe(true);
    expect(created.body.isYorhaEdition).toBe(true);

    const updated = await server
      .put(`/api/admin/games/${created.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "007 First Light",
        description: "A deluxe pack.",
        thumbnailUrl: "https://example.com/007.jpg",
        dropboxPath: "/Games/007.zip",
        version: "1.0",
        sizeLabel: "40 GB",
        executableRelativePath: "Game.exe",
        enabled: true,
        isDeluxeEdition: true,
        includesAllDLC: false,
        isGotyEdition: false,
        isYorhaEdition: false
      })
      .expect(200);

    expect(updated.body.isDeluxeEdition).toBe(true);
    expect(updated.body.includesAllDLC).toBe(false);
    expect(updated.body.isGotyEdition).toBe(false);
    expect(updated.body.isYorhaEdition).toBe(false);
  });

  it("keeps drafts out of the public library and preserves published games", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const activation = await server
      .post("/api/activate")
      .send({ code: codeResponse.body[0].code, deviceLabel: "Draft Tester" })
      .expect(201);
    const deviceToken = activation.body.token;

    const draft = await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Draft Game",
        description: "Not ready yet.",
        thumbnailUrl: "https://example.com/draft.jpg",
        dropboxPath: "/Games/draft.zip",
        status: "draft"
      })
      .expect(201);
    expect(draft.body.status).toBe("draft");
    expect(draft.body.enabled).toBe(false);

    const published = await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Live Game",
        description: "Ready.",
        thumbnailUrl: "https://example.com/live.jpg",
        dropboxPath: "/Games/live.zip",
        executableRelativePath: "Game.exe",
        status: "published"
      })
      .expect(201);
    expect(published.body.status).toBe("published");

    const catalog = await server.get("/api/games").set("Authorization", `Bearer ${deviceToken}`).expect(200);
    expect(catalog.body).toHaveLength(1);
    expect(catalog.body[0].id).toBe(published.body.id);
  });

  it("allows incomplete drafts and rejects incomplete publishes", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const draft = await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "",
        description: "",
        thumbnailUrl: "",
        dropboxPath: "",
        status: "draft"
      })
      .expect(201);
    expect(draft.body.status).toBe("draft");
    expect(draft.body.title).toBe("Untitled draft");
    expect(draft.body.description).toBe("");
    expect(draft.body.thumbnailUrl).toBe("");
    expect(draft.body.dropboxPath).toBe("");

    await server
      .post("/api/admin/games")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        title: "Almost Ready",
        description: "",
        thumbnailUrl: "https://example.com/thumb.jpg",
        dropboxPath: "/Games/almost.zip",
        status: "published"
      })
      .expect(400);
  });

  it("requires an activated device to browse games", async () => {
    const server = await testServer();
    await server.get("/api/games").expect(401);
  });

  it("allows the owner to disable and re-enable activation codes without resetting uses", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 2 })
      .expect(201);
    const created = codeResponse.body[0];
    expect(created.enabled).toBe(true);
    expect(created.disabled).toBe(false);

    await server.patch(`/api/admin/activation-codes/${created.id}`).send({ enabled: false }).expect(401);

    const disabled = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: false })
      .expect(200);
    expect(disabled.body.enabled).toBe(false);
    expect(disabled.body.disabled).toBe(true);

    const rejected = await server.post("/api/activate").send({ code: created.code, deviceLabel: "Blocked PC" }).expect(403);
    expect(rejected.body.error).toBe("ACTIVATION_CODE_DISABLED");

    const afterReject = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const rejectedCode = afterReject.body.find((item: { id: string }) => item.id === created.id);
    expect(rejectedCode.uses).toBe(0);

    const reenabled = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
    expect(reenabled.body.enabled).toBe(true);
    expect(reenabled.body.uses).toBe(0);

    const renamed = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ assignedName: "Family PC" })
      .expect(200);
    expect(renamed.body.assignedName).toBe("Family PC");
    expect(renamed.body.enabled).toBe(true);

    const activation = await server.post("/api/activate").send({ code: created.code, deviceLabel: "Allowed PC" }).expect(201);
    expect(activation.body.device.label).toBe("Allowed PC");
    expect(activation.body.assignedName).toBe("Family PC");

    const afterUse = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: false })
      .expect(200);
    expect(afterUse.body.uses).toBe(1);

    const stillActive = await server
      .get("/api/games")
      .set("Authorization", `Bearer ${activation.body.token}`)
      .expect(200);
    expect(Array.isArray(stillActive.body)).toBe(true);

    const restored = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
    expect(restored.body.uses).toBe(1);
    expect(restored.body.maxUses).toBe(2);
  });

  it("allows the owner to refresh an exhausted code use count back to 0", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const created = codeResponse.body[0];

    const first = await server.post("/api/activate").send({ code: created.code, deviceLabel: "First PC" }).expect(201);
    expect(first.body.device.label).toBe("First PC");

    await server.post("/api/activate").send({ code: created.code, deviceLabel: "Blocked PC" }).expect(400);

    const exhausted = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(exhausted.body.find((item: { id: string }) => item.id === created.id).uses).toBe(1);

    await server.patch(`/api/admin/activation-codes/${created.id}`).send({ resetUses: true }).expect(401);

    const refreshed = await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ resetUses: true })
      .expect(200);
    expect(refreshed.body.uses).toBe(0);
    expect(refreshed.body.maxUses).toBe(1);
    expect(refreshed.body.devices).toHaveLength(1);
    expect(refreshed.body.devices[0].label).toBe("First PC");

    const second = await server.post("/api/activate").send({ code: created.code, deviceLabel: "Second PC" }).expect(201);
    expect(second.body.device.label).toBe("Second PC");

    const afterSecond = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const code = afterSecond.body.find((item: { id: string }) => item.id === created.id);
    expect(code.uses).toBe(1);
    expect(code.devices).toHaveLength(2);

    const stillActive = await server
      .get("/api/games")
      .set("Authorization", `Bearer ${first.body.token}`)
      .expect(200);
    expect(Array.isArray(stillActive.body)).toBe(true);
  });

  it("stores device hostname/platform on activation codes and allows deleting disabled codes", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const created = codeResponse.body[0];
    expect(created.devices).toEqual([]);

    const activation = await server
      .post("/api/activate")
      .send({ code: created.code, deviceLabel: "DESKTOP-JOHN", platform: "Windows" })
      .expect(201);
    expect(activation.body.device.label).toBe("DESKTOP-JOHN");
    expect(activation.body.device.platform).toBe("Windows");

    const codes = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const code = codes.body.find((item: { id: string }) => item.id === created.id);
    expect(code.devices).toHaveLength(1);
    expect(code.devices[0].label).toBe("DESKTOP-JOHN");
    expect(code.devices[0].platform).toBe("Windows");

    await server
      .delete(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(400);

    await server
      .patch(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ enabled: false })
      .expect(200);

    await server
      .delete(`/api/admin/activation-codes/${created.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(204);

    const afterDelete = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(afterDelete.body.find((item: { id: string }) => item.id === created.id)).toBeUndefined();

    const revoked = await server.get("/api/games").set("Authorization", `Bearer ${activation.body.token}`).expect(401);
    expect(revoked.body.error).toBe("DEVICE_REVOKED");
  });

  it("allows the owner to revoke a device without disabling its activation code", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;

    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 2 })
      .expect(201);
    const created = codeResponse.body[0];

    const first = await server.post("/api/activate").send({ code: created.code, deviceLabel: "PC One" }).expect(201);
    const second = await server.post("/api/activate").send({ code: created.code, deviceLabel: "PC Two" }).expect(201);

    await server.delete(`/api/admin/devices/${first.body.device.id}`).expect(401);

    await server
      .delete(`/api/admin/devices/${first.body.device.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(204);

    const revoked = await server.get("/api/games").set("Authorization", `Bearer ${first.body.token}`).expect(401);
    expect(revoked.body.error).toBe("DEVICE_REVOKED");

    const stillActive = await server.get("/api/games").set("Authorization", `Bearer ${second.body.token}`).expect(200);
    expect(Array.isArray(stillActive.body)).toBe(true);

    const codes = await server
      .get("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    const code = codes.body.find((item: { id: string }) => item.id === created.id);
    expect(code.enabled).toBe(true);
    expect(code.uses).toBe(2);

    const devices = await server
      .get("/api/admin/devices")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect(devices.body).toHaveLength(1);
    expect(devices.body[0].label).toBe("PC Two");
  });

  it("checks app updates from a Dropbox manifest and issues installer links only when newer", async () => {
    const sha256 = "a".repeat(64);
    const manifest = {
      version: "0.5.0",
      installerPath: "/Releases/Game-Manager-Setup-0.5.0.exe",
      installerName: "Game-Manager-Setup-0.5.0.exe",
      installerSize: 82_000_000,
      sha256,
      publishedAt: "2026-07-17T00:00:00.000Z",
      notes: "Updater release"
    };
    const dropbox: DropboxService = {
      downloadFileText: async (filePath) => {
        if (filePath !== "/Releases/latest.json") throw new Error("Dropbox could not find that file path.");
        return JSON.stringify(manifest);
      },
      getFileMetadata: async (filePath) => {
        if (filePath !== manifest.installerPath) throw new Error("Dropbox could not find that file path.");
        return {
          name: "Game-Manager-Setup-0.5.0.exe",
          pathDisplay: filePath,
          pathLower: filePath.toLowerCase(),
          size: 82_000_000
        };
      },
      getTemporaryDownloadLink: async (filePath) => {
        if (filePath !== manifest.installerPath) throw new Error("Dropbox could not find that file path.");
        return {
          url: "https://dl.dropboxusercontent.com/releases/Game-Manager-Setup-0.5.0.exe",
          expiresAt: null
        };
      },
      resolveSharedLinkPath: async () => manifest.installerPath,
      hashFile: async () => ({ sha256, size: 82_000_000 }),
      uploadFileText: async () => {}
    };

    const server = await testServer({
      manifestPath: "/Releases/latest.json",
      dropbox
    });
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const adminToken = login.body.token;
    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const activation = await server
      .post("/api/activate")
      .send({ code: codeResponse.body[0].code, deviceLabel: "Update PC" })
      .expect(201);
    const deviceToken = activation.body.token;

    await server.get("/api/updates/check?currentVersion=0.4.0").expect(401);

    const upToDate = await server
      .get("/api/updates/check")
      .query({ currentVersion: "0.5.0" })
      .set("Authorization", `Bearer ${deviceToken}`)
      .expect(200);
    expect(upToDate.body.updateAvailable).toBe(false);
    expect(upToDate.body.latestVersion).toBe("0.5.0");

    const available = await server
      .get("/api/updates/check")
      .query({ currentVersion: "0.4.0" })
      .set("Authorization", `Bearer ${deviceToken}`)
      .expect(200);
    expect(available.body.updateAvailable).toBe(true);
    expect(available.body.latestVersion).toBe("0.5.0");
    expect(available.body.sha256).toBe(sha256);
    expect(available.body.installerFileName).toBe("Game-Manager-Setup-0.5.0.exe");
    expect(available.body.sizeBytes).toBe(82_000_000);

    const download = await server
      .post("/api/updates/download")
      .set("Authorization", `Bearer ${deviceToken}`)
      .send({ currentVersion: "0.4.0" })
      .expect(200);
    expect(download.body.url).toContain("dropboxusercontent.com");
    expect(download.body.sha256).toBe(sha256);
    expect(download.body.version).toBe("0.5.0");

    await server
      .post("/api/updates/download")
      .set("Authorization", `Bearer ${deviceToken}`)
      .send({ currentVersion: "0.5.0" })
      .expect(409);
  });

  it("rejects malformed update manifests and unauthenticated update requests", async () => {
    const dropbox: DropboxService = {
      downloadFileText: async () => JSON.stringify({ version: "oops", installerPath: "relative.exe", sha256: "bad" }),
      getFileMetadata: async () => ({ name: "x", pathDisplay: "/x", pathLower: "/x", size: 1 }),
      getTemporaryDownloadLink: async () => ({ url: "https://example.com/x", expiresAt: null }),
      resolveSharedLinkPath: async () => "/x",
      hashFile: async () => ({ sha256: "0".repeat(64), size: 1 }),
      uploadFileText: async () => {}
    };
    const server = await testServer({
      manifestPath: "/Releases/latest.json",
      dropbox
    });
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${login.body.token}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const activation = await server
      .post("/api/activate")
      .send({ code: codeResponse.body[0].code, deviceLabel: "Bad Manifest PC" })
      .expect(201);

    await server
      .get("/api/updates/check")
      .query({ currentVersion: "0.4.0" })
      .set("Authorization", `Bearer ${activation.body.token}`)
      .expect(400);
  });

  it("reports no update when DROPBOX_UPDATE_MANIFEST_PATH is empty", async () => {
    const server = await testServer();
    const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${login.body.token}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const activation = await server
      .post("/api/activate")
      .send({ code: codeResponse.body[0].code, deviceLabel: "No Update PC" })
      .expect(201);

    const check = await server
      .get("/api/updates/check")
      .query({ currentVersion: "0.4.0" })
      .set("Authorization", `Bearer ${activation.body.token}`)
      .expect(200);
    expect(check.body.updateAvailable).toBe(false);
    expect(check.body.latestVersion).toBeNull();
  });
});

const MANIFEST_PATH = "/Releases/latest.json";

type ReleaseFile = { name: string; size: number; sha256?: string; rev?: string; contentHash?: string; serverModified?: string };

function makeReleaseDropbox(options: {
  files?: Record<string, ReleaseFile>;
  manifest?: string | null;
  sharedLinks?: Record<string, string>;
  uploadShouldFail?: boolean;
}): { dropbox: DropboxService; uploads: Record<string, string>; getManifest: () => string | null } {
  const files = options.files ?? {};
  const sharedLinks = options.sharedLinks ?? {};
  const uploads: Record<string, string> = {};
  let manifest = options.manifest ?? null;

  const dropbox: DropboxService = {
    getTemporaryDownloadLink: async (filePath) => ({
      url: "https://dl.dropboxusercontent.com" + filePath,
      expiresAt: null
    }),
    getFileMetadata: async (filePath) => {
      const file =
        files[filePath] ??
        Object.entries(files).find(([key]) => key.toLowerCase() === filePath.toLowerCase())?.[1];
      if (!file) throw new Error("Dropbox could not find that file path.");
      return {
        name: file.name,
        pathDisplay: filePath.startsWith("/") ? filePath : `/${filePath}`,
        pathLower: (Object.keys(files).find((key) => key.toLowerCase() === filePath.toLowerCase()) ?? filePath).toLowerCase(),
        size: file.size,
        rev: file.rev ?? `rev-${file.name}`,
        contentHash: file.contentHash ?? `content-${file.name}`,
        serverModified: file.serverModified ?? "2026-07-17T05:00:00Z"
      };
    },
    downloadFileText: async (filePath) => {
      if (filePath === MANIFEST_PATH) {
        if (manifest == null) throw new Error("Dropbox could not find that file path.");
        return manifest;
      }
      throw new Error("Dropbox could not find that file path.");
    },
    resolveSharedLinkPath: async (url) => {
      const resolved = sharedLinks[url];
      if (!resolved) throw new Error("Dropbox could not find that file path.");
      return resolved;
    },
    hashFile: async (filePath, maxBytes) => {
      const file =
        files[filePath] ??
        Object.entries(files).find(([key]) => key.toLowerCase() === filePath.toLowerCase())?.[1];
      if (!file) throw new Error("Dropbox could not find that file path.");
      if (file.size > maxBytes) {
        const { DropboxFileTooLargeError } = await import("../src/dropbox.js");
        throw new DropboxFileTooLargeError();
      }
      return {
        sha256: file.sha256 ?? "a".repeat(64),
        size: file.size,
        rev: file.rev ?? `rev-${file.name}`,
        contentHash: file.contentHash ?? `content-${file.name}`,
        serverModified: file.serverModified ?? "2026-07-17T05:00:00Z"
      };
    },
    uploadFileText: async (filePath, content) => {
      if (options.uploadShouldFail) throw new Error("Dropbox upload failed.");
      uploads[filePath] = content;
      if (filePath === MANIFEST_PATH) manifest = content;
    }
  };

  return { dropbox, uploads, getManifest: () => manifest };
}

function manifestJson(version: string, installerPath: string, sha256: string, notes?: string, size = 82_000_000): string {
  const installerName = installerPath.split("/").filter(Boolean).pop() || `Game-Manager-Setup-${version}.exe`;
  const manifest: Record<string, string | number> = {
    version,
    installerPath,
    installerName,
    installerSize: size,
    sha256,
    publishedAt: "2026-07-17T00:00:00.000Z"
  };
  if (notes) manifest.notes = notes;
  return JSON.stringify(manifest);
}

async function adminToken(server: Awaited<ReturnType<typeof testServer>>): Promise<string> {
  const login = await server.post("/api/admin/login").send({ password: "owner-password" }).expect(200);
  return login.body.token as string;
}

async function validateReleaseForPublish(
  server: Awaited<ReturnType<typeof testServer>>,
  token: string,
  body: { version: string; installerSource: string; notes?: string }
) {
  return server
    .post("/api/admin/releases/validate")
    .set("Authorization", `Bearer ${token}`)
    .send(body)
    .expect(200);
}

async function publishValidatedRelease(
  server: Awaited<ReturnType<typeof testServer>>,
  token: string,
  body: { version: string; installerSource: string; notes?: string }
) {
  const validation = await validateReleaseForPublish(server, token, body);
  return server
    .post("/api/admin/releases/publish")
    .set("Authorization", `Bearer ${token}`)
    .send({ ...body, validationToken: validation.body.validationToken });
}

describe("Admin releases", () => {
  it("requires admin authentication for every release endpoint", async () => {
    const server = await testServer({ manifestPath: MANIFEST_PATH });
    await server.get("/api/admin/releases").expect(401);
    await server.post("/api/admin/releases/validate").send({ version: "0.6.0", installerSource: "/x.exe" }).expect(401);
    await server.post("/api/admin/releases/publish").send({ version: "0.6.0", installerSource: "/x.exe" }).expect(401);
    await server.post("/api/admin/releases/some-id/rollback").expect(401);
    await server.delete("/api/admin/releases/some-id").expect(401);
  });

  it("reads the current release, size, and installer presence from the manifest", async () => {
    const sha = "b".repeat(64);
    const { dropbox } = makeReleaseDropbox({
      files: { "/Releases/Game-Manager-Setup-0.5.0.exe": { name: "Game-Manager-Setup-0.5.0.exe", size: 82_000_000, sha256: sha } },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", sha, "Initial")
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);

    const overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.configured).toBe(true);
    expect(overview.body.current.version).toBe("0.5.0");
    expect(overview.body.current.installerFileName).toBe("Game-Manager-Setup-0.5.0.exe");
    expect(overview.body.current.sha256).toBe(sha);
    expect(overview.body.current.existsInDropbox).toBe(true);
    expect(overview.body.current.sizeBytes).toBe(82_000_000);
  });

  it("validates a newer release and calculates the SHA-256 from streamed bytes", async () => {
    const sha = "c".repeat(64);
    const { dropbox } = makeReleaseDropbox({
      files: { "/Releases/Game-Manager-Setup-0.6.0.exe": { name: "Game-Manager-Setup-0.6.0.exe", size: 90_000_000, sha256: sha } },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);

    const preview = await server
      .post("/api/admin/releases/validate")
      .set("Authorization", `Bearer ${token}`)
      .send({ version: "0.6.0", installerSource: "/Releases/Game-Manager-Setup-0.6.0.exe", notes: "New" })
      .expect(200);
    expect(preview.body.version).toBe("0.6.0");
    expect(preview.body.currentVersion).toBe("0.5.0");
    expect(preview.body.isNewer).toBe(true);
    expect(preview.body.isExe).toBe(true);
    expect(preview.body.sha256).toBe(sha);
    expect(preview.body.sizeBytes).toBe(90_000_000);
    expect(preview.body.installerFileName).toBe("Game-Manager-Setup-0.6.0.exe");
  });

  it("resolves a Dropbox shared link to a canonical installer path", async () => {
    const sha = "d".repeat(64);
    const link = "https://www.dropbox.com/s/abc123/Game-Manager-Setup-0.6.0.exe?dl=0";
    const { dropbox } = makeReleaseDropbox({
      files: { "/Releases/Game-Manager-Setup-0.6.0.exe": { name: "Game-Manager-Setup-0.6.0.exe", size: 50_000_000, sha256: sha } },
      sharedLinks: { [link]: "/Releases/Game-Manager-Setup-0.6.0.exe" },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);

    const preview = await server
      .post("/api/admin/releases/validate")
      .set("Authorization", `Bearer ${token}`)
      .send({ version: "0.6.0", installerSource: link })
      .expect(200);
    expect(preview.body.installerPath).toBe("/Releases/Game-Manager-Setup-0.6.0.exe");
    expect(preview.body.sha256).toBe(sha);
  });

  it("rejects invalid semver, non-newer versions, bad sources, missing files, non-exe, and oversized installers", async () => {
    const { dropbox } = makeReleaseDropbox({
      files: {
        "/Releases/Game-Manager-Setup-0.6.0.exe": { name: "Game-Manager-Setup-0.6.0.exe", size: 90_000_000 },
        "/Releases/notes.zip": { name: "notes.zip", size: 1_000 },
        "/Releases/Game-Manager-Setup-9.9.9.exe": { name: "Game-Manager-Setup-9.9.9.exe", size: 2_000_000_000 }
      },
      manifest: manifestJson("0.6.0", "/Releases/Game-Manager-Setup-0.6.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox, maxInstallerSize: 500 * 1024 * 1024 });
    const token = await adminToken(server);
    const validate = (body: Record<string, unknown>) =>
      server.post("/api/admin/releases/validate").set("Authorization", `Bearer ${token}`).send(body);

    await validate({ version: "not-a-version", installerSource: "/Releases/Game-Manager-Setup-0.6.0.exe" }).expect(400);
    await validate({ version: "https://evil.example.com/malware.exe", installerSource: "/Releases/Game-Manager-Setup-0.6.0.exe" }).expect(400);

    // Arbitrary non-Dropbox URL as the source.
    await validate({ version: "0.7.0", installerSource: "https://evil.example.com/Game.exe" }).expect(400);
    // Not a canonical Dropbox path.
    await validate({ version: "0.7.0", installerSource: "Game-Manager-Setup.exe" }).expect(400);
    // Missing file.
    await validate({ version: "0.7.0", installerSource: "/Releases/does-not-exist.exe" }).expect(404);
    // Non-exe file.
    await validate({ version: "0.7.0", installerSource: "/Releases/notes.zip" }).expect(400);
    // Oversized installer.
    await validate({ version: "0.7.0", installerSource: "/Releases/Game-Manager-Setup-9.9.9.exe" }).expect(400);

    // Same version validates structurally but is flagged not-newer, and publish is refused.
    const sameVersion = await validate({ version: "0.6.0", installerSource: "/Releases/Game-Manager-Setup-0.6.0.exe" }).expect(200);
    expect(sameVersion.body.isNewer).toBe(false);
    await server
      .post("/api/admin/releases/publish")
      .set("Authorization", `Bearer ${token}`)
      .send({
        version: "0.6.0",
        installerSource: "/Releases/Game-Manager-Setup-0.6.0.exe",
        validationToken: sameVersion.body.validationToken
      })
      .expect(400);
  });

  it("handles a malformed current manifest without crashing the releases view", async () => {
    const { dropbox } = makeReleaseDropbox({
      files: {},
      manifest: "{ not valid json"
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);

    const overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.configured).toBe(true);
    expect(overview.body.current).toBeNull();
    expect(typeof overview.body.currentError).toBe("string");
  });

  it("publishes a release, writes the correct manifest, and records history", async () => {
    const sha = "e".repeat(64);
    const installerPath = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const env = makeReleaseDropbox({
      files: { [installerPath]: { name: "Game-Manager-Setup-0.6.0.exe", size: 88_000_000, sha256: sha } },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    const published = await publishValidatedRelease(server, token, {
      version: "0.6.0",
      installerSource: installerPath,
      notes: "Adds <b>releases</b> tab"
    });
    expect(published.status).toBe(201);
    expect(published.body.release.version).toBe("0.6.0");
    expect(published.body.release.active).toBe(true);

    const written = JSON.parse(env.uploads[MANIFEST_PATH]);
    expect(written.version).toBe("0.6.0");
    expect(written.installerPath).toBe(installerPath);
    expect(written.installerName).toBe("Game-Manager-Setup-0.6.0.exe");
    expect(written.sha256).toBe(sha);
    expect(written.installerSize).toBe(88_000_000);
    expect(written.dropboxRevision).toBe("rev-Game-Manager-Setup-0.6.0.exe");
    expect(written.notes).toBe("Adds <b>releases</b> tab");
    expect(typeof written.publishedAt).toBe("string");
    expect(written.dropboxContentHash).toBeUndefined();
    expect(written.dropboxRev).toBeUndefined();

    const overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.current.version).toBe("0.6.0");
    expect(overview.body.history).toHaveLength(1);
    expect(overview.body.history[0].active).toBe(true);
    expect(overview.body.history[0].notes).toBe("Adds <b>releases</b> tab");
  });

  it("rejects publishing when the installer changes after validation", async () => {
    const installerPath = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const files: Record<string, ReleaseFile> = {
      [installerPath]: {
        name: "Game-Manager-Setup-0.6.0.exe",
        size: 88_000_000,
        sha256: "5".repeat(64),
        rev: "rev-before"
      }
    };
    const env = makeReleaseDropbox({
      files,
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    const validation = await validateReleaseForPublish(server, token, {
      version: "0.6.0",
      installerSource: installerPath
    });
    files[installerPath] = {
      ...files[installerPath],
      size: 88_100_000,
      sha256: "6".repeat(64),
      rev: "rev-after"
    };

    await server
      .post("/api/admin/releases/publish")
      .set("Authorization", `Bearer ${token}`)
      .send({ version: "0.6.0", installerSource: installerPath, validationToken: validation.body.validationToken })
      .expect(409);
  });

  it("refuses update downloads when the pinned manifest metadata no longer matches Dropbox", async () => {
    const installerPath = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const { dropbox } = makeReleaseDropbox({
      files: {
        [installerPath]: {
          name: "Game-Manager-Setup-0.6.0.exe",
          size: 90_000_000,
          sha256: "7".repeat(64),
          rev: "rev-after"
        }
      },
      manifest: JSON.stringify({
        version: "0.6.0",
        installerPath,
        sha256: "8".repeat(64),
        installerSize: 88_000_000,
        dropboxRev: "rev-before"
      })
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);
    const codeResponse = await server
      .post("/api/admin/activation-codes")
      .set("Authorization", `Bearer ${token}`)
      .send({ count: 1, maxUses: 1 })
      .expect(201);
    const activation = await server
      .post("/api/activate")
      .send({ code: codeResponse.body[0].code, deviceLabel: "Stale Manifest PC" })
      .expect(201);

    const download = await server
      .post("/api/updates/download")
      .set("Authorization", `Bearer ${activation.body.token}`)
      .send({ currentVersion: "0.5.0" })
      .expect(409);
    expect(download.body.error).toBe("UPDATE_INSTALLER_CHANGED");
  });

  it("does not replace the active release when the manifest upload fails", async () => {
    const installerPath = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const env = makeReleaseDropbox({
      files: { [installerPath]: { name: "Game-Manager-Setup-0.6.0.exe", size: 88_000_000 } },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64)),
      uploadShouldFail: true
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    const failedPublish = await publishValidatedRelease(server, token, { version: "0.6.0", installerSource: installerPath });
    expect(failedPublish.status).toBe(502);

    // Manifest still points at the old version; history stayed empty.
    expect(env.getManifest()).toContain("0.5.0");
    const overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.history).toHaveLength(0);
    expect(overview.body.current.version).toBe("0.5.0");
  });

  it("blocks a second publish while one is already in progress", async () => {
    const installerPath = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const installerPathB = "/Releases/Game-Manager-Setup-0.6.1.exe";
    const uploads: Record<string, string> = {};
    let releaseGate: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    let hashCalls = 0;
    const dropbox: DropboxService = {
      getTemporaryDownloadLink: async (p) => ({ url: "https://dl.dropboxusercontent.com" + p, expiresAt: null }),
      getFileMetadata: async (p) => {
        if (p !== installerPath && p !== installerPathB) throw new Error("Dropbox could not find that file path.");
        const name = p.split("/").pop() || "setup.exe";
        return {
          name,
          pathDisplay: p,
          pathLower: p.toLowerCase(),
          size: 88_000_000,
          rev: `rev-${name}`,
          contentHash: `content-${name}`,
          serverModified: "2026-07-17T05:00:00Z"
        };
      },
      downloadFileText: async () => {
        throw new Error("Dropbox could not find that file path.");
      },
      resolveSharedLinkPath: async () => installerPath,
      hashFile: async () => {
        hashCalls += 1;
        if (hashCalls > 2) await gate; // validation hashes first; publish holds the lock.
        return { sha256: "f".repeat(64), size: 88_000_000 };
      },
      uploadFileText: async (p, content) => {
        uploads[p] = content;
      }
    };
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox });
    const token = await adminToken(server);
    const firstValidation = await validateReleaseForPublish(server, token, { version: "0.6.0", installerSource: installerPath });
    const secondValidation = await validateReleaseForPublish(server, token, { version: "0.6.1", installerSource: installerPathB });

    // `.then` forces supertest to dispatch the request now so it can grab the publish lock.
    const firstDone = server
      .post("/api/admin/releases/publish")
      .set("Authorization", `Bearer ${token}`)
      .send({ version: "0.6.0", installerSource: installerPath, validationToken: firstValidation.body.validationToken })
      .then((response) => response);

    // Give the first request time to acquire the publish lock before firing the second.
    await new Promise((resolve) => setTimeout(resolve, 100));
    const second = await server
      .post("/api/admin/releases/publish")
      .set("Authorization", `Bearer ${token}`)
      .send({ version: "0.6.1", installerSource: installerPathB, validationToken: secondValidation.body.validationToken });

    releaseGate();
    const firstResult = await firstDone;

    expect(second.status).toBe(409);
    expect(second.body.error).toContain("Another release");
    expect(firstResult.status).toBe(201);
    expect(firstResult.body.release.version).toBe("0.6.0");
  });

  it("rolls back to a previous release when its installer still exists", async () => {
    const shaA = "1".repeat(64);
    const shaB = "2".repeat(64);
    const pathA = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const pathB = "/Releases/Game-Manager-Setup-0.7.0.exe";
    const env = makeReleaseDropbox({
      files: {
        [pathA]: { name: "Game-Manager-Setup-0.6.0.exe", size: 80_000_000, sha256: shaA },
        [pathB]: { name: "Game-Manager-Setup-0.7.0.exe", size: 85_000_000, sha256: shaB }
      },
      manifest: manifestJson("0.5.0", "/Releases/Game-Manager-Setup-0.5.0.exe", "a".repeat(64))
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    expect((await publishValidatedRelease(server, token, { version: "0.6.0", installerSource: pathA })).status).toBe(201);
    expect((await publishValidatedRelease(server, token, { version: "0.7.0", installerSource: pathB })).status).toBe(201);

    let overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.current.version).toBe("0.7.0");
    const oldRelease = overview.body.history.find((r: { version: string }) => r.version === "0.6.0");
    expect(oldRelease).toBeTruthy();

    const rolledBack = await server
      .post(`/api/admin/releases/${oldRelease.id}/rollback`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(rolledBack.body.release.version).toBe("0.6.0");
    expect(rolledBack.body.release.active).toBe(true);

    const writtenManifest = JSON.parse(env.getManifest() as string);
    expect(writtenManifest.version).toBe("0.6.0");
    expect(writtenManifest.sha256).toBe(shaA);

    overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.current.version).toBe("0.6.0");
  });

  it("blocks rollback when the release installer is missing from Dropbox", async () => {
    const shaA = "3".repeat(64);
    const shaB = "4".repeat(64);
    const pathA = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const pathB = "/Releases/Game-Manager-Setup-0.7.0.exe";
    const env = makeReleaseDropbox({
      files: {
        [pathA]: { name: "Game-Manager-Setup-0.6.0.exe", size: 80_000_000, sha256: shaA },
        [pathB]: { name: "Game-Manager-Setup-0.7.0.exe", size: 85_000_000, sha256: shaB }
      },
      manifest: null
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    expect((await publishValidatedRelease(server, token, { version: "0.6.0", installerSource: pathA })).status).toBe(201);
    expect((await publishValidatedRelease(server, token, { version: "0.7.0", installerSource: pathB })).status).toBe(201);

    const overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    const oldRelease = overview.body.history.find((r: { version: string }) => r.version === "0.6.0");

    // The installer for 0.6.0 disappears from Dropbox after it was published.
    const originalMeta = env.dropbox.getFileMetadata;
    env.dropbox.getFileMetadata = async (p: string) => {
      if (p === pathA) throw new Error("Dropbox could not find that file path.");
      return originalMeta(p);
    };

    await server
      .post(`/api/admin/releases/${oldRelease.id}/rollback`)
      .set("Authorization", `Bearer ${token}`)
      .expect(409);
  });

  it("deletes an inactive release from history but refuses the active one", async () => {
    const shaA = "a".repeat(64);
    const shaB = "b".repeat(64);
    const pathA = "/Releases/Game-Manager-Setup-0.6.0.exe";
    const pathB = "/Releases/Game-Manager-Setup-0.7.0.exe";
    const env = makeReleaseDropbox({
      files: {
        [pathA]: { name: "Game-Manager-Setup-0.6.0.exe", size: 80_000_000, sha256: shaA },
        [pathB]: { name: "Game-Manager-Setup-0.7.0.exe", size: 85_000_000, sha256: shaB }
      },
      manifest: null
    });
    const server = await testServer({ manifestPath: MANIFEST_PATH, dropbox: env.dropbox });
    const token = await adminToken(server);

    expect((await publishValidatedRelease(server, token, { version: "0.6.0", installerSource: pathA })).status).toBe(201);
    expect((await publishValidatedRelease(server, token, { version: "0.7.0", installerSource: pathB })).status).toBe(201);

    let overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    const active = overview.body.history.find((r: { version: string }) => r.version === "0.7.0");
    const inactive = overview.body.history.find((r: { version: string }) => r.version === "0.6.0");
    expect(active.active).toBe(true);
    expect(inactive.active).toBe(false);

    await server
      .delete(`/api/admin/releases/${active.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(409);

    const deleted = await server
      .delete(`/api/admin/releases/${inactive.id}`)
      .set("Authorization", `Bearer ${token}`)
      .expect(200);
    expect(deleted.body).toEqual({ deleted: true, version: "0.6.0" });

    overview = await server.get("/api/admin/releases").set("Authorization", `Bearer ${token}`).expect(200);
    expect(overview.body.history.some((r: { version: string }) => r.version === "0.6.0")).toBe(false);
    expect(overview.body.current.version).toBe("0.7.0");
    expect(env.getManifest()).toContain("0.7.0");
  });

  it("escapes release notes and displayed values in the admin page", () => {
    const html = adminPage();
    expect(html).toContain("escapeHtml(current.notes)");
    expect(html).toContain("escapeHtml(preview.version)");
    expect(html).toContain('data-view-button="releases"');
  });
});
