import { describe, expect, it } from "vitest";
import { stripArchiveNameFromExecutablePath } from "@game-manager/shared";

describe("stripArchiveNameFromExecutablePath", () => {
  it("strips Explorer-style archive prefixes", () => {
    expect(stripArchiveNameFromExecutablePath("HollowKnight.zip\\Hollow Knight\\hollow_knight.exe")).toBe(
      "Hollow Knight/hollow_knight.exe"
    );
    expect(stripArchiveNameFromExecutablePath("Game.7z/Folder/Game.exe")).toBe("Folder/Game.exe");
    expect(stripArchiveNameFromExecutablePath("Game.rar/Sub/Game.exe")).toBe("Sub/Game.exe");
  });

  it("keeps paths that do not start with an archive segment", () => {
    expect(stripArchiveNameFromExecutablePath("Folder/Game.exe")).toBe("Folder/Game.exe");
    expect(stripArchiveNameFromExecutablePath("Game.exe")).toBe("Game.exe");
  });

  it("drops drive and leading slash prefixes", () => {
    expect(stripArchiveNameFromExecutablePath("C:\\Games\\Game.exe")).toBe("Games/Game.exe");
    expect(stripArchiveNameFromExecutablePath("/Folder/Game.exe")).toBe("Folder/Game.exe");
  });
});
